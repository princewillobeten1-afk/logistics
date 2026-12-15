"""Google Gemini REST client for Python worker agents.

Routes deep orchestration / reasoning jobs to Gemini Neon (`gemini-4-neon`) and
all specialist jobs to Gemini Hydrogen (`gemini-4-hydrogen`), with a per-model
cooldown cache on HTTP 429 / 404 so quota-limited models fall back immediately
to `gemini-4-hydrogen` -> `gemini-3.1-flash-lite` without wasting retry cycles.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any

import httpx

from logistics.config import Settings, get_settings
from logistics.llm.base import LLMClient, LLMRequest, LLMResponse, ProviderError
from logistics.llm.ratelimit import TokenBucket
from logistics.llm.registry import Job
from logistics.obs import get_logger

log = get_logger(__name__)

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"
FALLBACK_GEMINI_MODEL = "gemini-3.1-flash-lite"

ORCHESTRATOR_JOBS: frozenset[Job] = frozenset(
    {
        Job.EXCEPTION_REASONING,
        Job.EXCEPTION_ESCALATION,
        Job.ROUTE_OPTIMIZATION,
        Job.ANALYTICS,
    }
)

_MODEL_COOLDOWN_UNTIL: dict[str, float] = {}
_COOLDOWN_SECONDS = 300.0
_OVERLOAD_COOLDOWN_SECONDS = 30.0


def clear_gemini_model_cooldowns() -> None:
    _MODEL_COOLDOWN_UNTIL.clear()


def resolve_gemini_model_for_job(job: Job, settings: Settings) -> str:
    if job in ORCHESTRATOR_JOBS:
        return (settings.gemini_orchestrator_model or "gemini-4-neon").strip()
    return (settings.gemini_model or "gemini-4-hydrogen").strip()


def _sanitize_schema_for_gemini(node: Any, defs: dict[str, Any]) -> dict[str, Any]:
    """Convert Pydantic JSON Schema ($defs, anyOf nullable) into Gemini responseSchema."""
    if not isinstance(node, dict):
        return {"type": "STRING"}

    if "$ref" in node:
        ref_name = str(node["$ref"]).rsplit("/", 1)[-1]
        return _sanitize_schema_for_gemini(defs.get(ref_name, {}), defs)

    nullable = False
    if "anyOf" in node and isinstance(node["anyOf"], list):
        non_null = [item for item in node["anyOf"] if item.get("type") != "null"]
        nullable = len(non_null) < len(node["anyOf"])
        base = _sanitize_schema_for_gemini(non_null[0] if non_null else {}, defs)
        if nullable:
            base["nullable"] = True
        if "description" in node and "description" not in base:
            base["description"] = node["description"]
        return base

    raw_type = str(node.get("type", "object")).upper()
    out: dict[str, Any] = {"type": raw_type}
    if "description" in node:
        out["description"] = str(node["description"])
    if "enum" in node and isinstance(node["enum"], list):
        out["enum"] = [str(v) for v in node["enum"]]

    if raw_type == "ARRAY":
        out["items"] = _sanitize_schema_for_gemini(node.get("items", {"type": "string"}), defs)
    elif raw_type == "OBJECT":
        props = node.get("properties")
        if isinstance(props, dict) and props:
            out["properties"] = {
                k: _sanitize_schema_for_gemini(v, defs) for k, v in props.items()
            }
        req = node.get("required")
        if isinstance(req, list) and req:
            out["required"] = [str(r) for r in req]
    return out


class GeminiClient(LLMClient):
    def __init__(
        self,
        settings: Settings | None = None,
        *,
        bucket: TokenBucket | None = None,
        fallback_client: LLMClient | None = None,
    ) -> None:
        self._settings = settings or get_settings()
        if not self._settings.has_gemini:
            raise ProviderError("GEMINI_API_KEY is not set.")
        self._api_key = self._settings.gemini_api_key.get_secret_value().strip()  # type: ignore[union-attr]
        self._http = httpx.AsyncClient(timeout=self._settings.llm_timeout_s)
        self._bucket = bucket or TokenBucket(self._settings.llm_max_rpm)
        self._sem = asyncio.Semaphore(self._settings.llm_max_concurrency)
        self._fallback = fallback_client
        self.default_max_attempts = self._settings.llm_max_attempts

    async def aclose(self) -> None:
        await self._http.aclose()
        if self._fallback is not None and hasattr(self._fallback, "aclose"):
            await self._fallback.aclose()

    def _candidate_models(self, req: LLMRequest) -> list[str]:
        primary = req.model_override or resolve_gemini_model_for_job(req.job, self._settings)
        default_spec = (self._settings.gemini_model or "gemini-4-hydrogen").strip()
        ordered: list[str] = []
        for m in (primary, default_spec, FALLBACK_GEMINI_MODEL):
            if m and m not in ordered:
                ordered.append(m)
        now = time.monotonic()
        active = [m for m in ordered if _MODEL_COOLDOWN_UNTIL.get(m, 0.0) <= now]
        return active or [ordered[-1]]

    def _build_body(self, req: LLMRequest, model_name: str) -> dict[str, Any]:
        spec = req.spec
        contents: list[dict[str, Any]] = []
        system_parts: list[str] = []
        if req.system:
            system_parts.append(req.system)

        for msg in req.messages:
            role = str(msg.get("role", "user")).lower()
            text = str(msg.get("content", "") or "")
            if role == "system":
                if text:
                    system_parts.append(text)
            else:
                gemini_role = "model" if role == "assistant" else "user"
                contents.append({"role": gemini_role, "parts": [{"text": text}]})

        if not contents:
            contents.append({"role": "user", "parts": [{"text": "Proceed."}]})

        gen_config: dict[str, Any] = {
            "maxOutputTokens": req.max_tokens or spec.max_tokens,
        }
        if not model_name.lower().startswith("gemini-4-"):
            gen_config["temperature"] = (
                req.temperature if req.temperature is not None else spec.temperature
            )
            gen_config["topP"] = spec.top_p

        if req.response_schema is not None and spec.supports_json_schema:
            raw_schema = req.response_schema.model_json_schema()
            defs = raw_schema.get("$defs", {}) if isinstance(raw_schema, dict) else {}
            gen_config["responseMimeType"] = "application/json"
            gen_config["responseSchema"] = _sanitize_schema_for_gemini(raw_schema, defs)

        body: dict[str, Any] = {
            "contents": contents,
            "generationConfig": gen_config,
        }
        if system_parts:
            body["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}
        return body

    async def complete(self, req: LLMRequest) -> LLMResponse:
        candidates = self._candidate_models(req)
        last_error: Exception | None = None

        for idx, model_name in enumerate(candidates):
            has_next = idx + 1 < len(candidates)
            body = self._build_body(req, model_name)
            url = f"{GEMINI_API_BASE}/{model_name}:generateContent"
            await self._bucket.acquire()
            started = time.monotonic()
            attempt_timeout = (
                min(self._settings.llm_timeout_s, 25.0)
                if has_next
                else self._settings.llm_timeout_s
            )
            try:
                async with self._sem:
                    res = await self._http.post(
                        url,
                        params={"key": self._api_key},
                        headers={
                            "Content-Type": "application/json",
                            "User-Agent": "aistudio-build",
                        },
                        json=body,
                        timeout=attempt_timeout,
                    )
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                _MODEL_COOLDOWN_UNTIL[model_name] = time.monotonic() + _OVERLOAD_COOLDOWN_SECONDS
                last_error = ProviderError(f"Gemini transport error on {model_name}: {exc}")
                log.warning("llm.gemini_transport", model=model_name, error=str(exc))
                continue

            if res.status_code in (400, 404, 429):
                _MODEL_COOLDOWN_UNTIL[model_name] = time.monotonic() + _COOLDOWN_SECONDS
                last_error = ProviderError(
                    f"Gemini {res.status_code} on {model_name}: {res.text[:240]}"
                )
                log.warning(
                    "llm.gemini_model_cooldown",
                    model=model_name,
                    status=res.status_code,
                    cooldown_s=_COOLDOWN_SECONDS,
                )
                continue

            if res.status_code >= 500:
                _MODEL_COOLDOWN_UNTIL[model_name] = time.monotonic() + _OVERLOAD_COOLDOWN_SECONDS
                last_error = ProviderError(
                    f"Gemini {res.status_code} on {model_name}: {res.text[:240]}"
                )
                log.warning(
                    "llm.gemini_model_overload",
                    model=model_name,
                    status=res.status_code,
                    cooldown_s=_OVERLOAD_COOLDOWN_SECONDS,
                )
                continue

            if res.status_code >= 400:
                raise ProviderError(
                    f"Gemini {res.status_code} on {model_name}: {res.text[:240]}"
                )

            data = res.json()
            latency_ms = int((time.monotonic() - started) * 1000)
            cand = (data.get("candidates") or [{}])[0]
            parts = (cand.get("content") or {}).get("parts") or []
            text = "".join(str(p.get("text", "")) for p in parts if isinstance(p, dict))
            usage = data.get("usageMetadata") or {}
            finish_reason = cand.get("finishReason")
            if isinstance(finish_reason, str) and finish_reason.upper() == "MAX_TOKENS":
                finish_reason = "length"
            elif isinstance(finish_reason, str) and finish_reason.upper() == "STOP":
                finish_reason = "stop"

            return LLMResponse(
                text=text,
                model=model_name,
                prompt_tokens=usage.get("promptTokenCount"),
                completion_tokens=usage.get("candidatesTokenCount"),
                latency_ms=latency_ms,
                finish_reason=finish_reason,
            )

        if self._fallback is not None:
            log.warning("llm.gemini_fallback_to_nvidia", job=str(req.job))
            return await self._fallback.complete(req)

        raise last_error or ProviderError("All Gemini models failed.")
