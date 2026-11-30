"use client";

import { useState } from "react";
import { Play, Plug, RefreshCw, Send, Workflow, Zap } from "lucide-react";
import type { MockFaultMode, WorkflowTriggerId } from "@/lib/qa/types";
import {
  formatMs,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";

const FAULT_MODES: MockFaultMode[] = [
  "SUCCESS",
  "AUTH_FAILURE",
  "INVALID_REQUEST",
  "TIMEOUT",
  "SERVER_ERROR",
  "RATE_LIMIT",
  "DELAYED",
  "DUPLICATE",
  "MISSING_DATA",
  "DOWNTIME",
  "RECOVERY",
];

export function QaIntegrationsPanel({
  data,
  busyAction,
  onRunTest,
  onRefresh,
  onNotify,
}: QaPanelSharedProps) {
  const [selectedProvider, setSelectedProvider] = useState<string>(
    data.mocks[0]?.provider ?? "carrier-gateway",
  );
  const [idempotencyKey, setIdempotencyKey] = useState("qa-idem-001");
  const [sending, setSending] = useState(false);
  const [lastResponse, setLastResponse] = useState<Record<string, unknown> | null>(null);

  const selected =
    data.mocks.find((m) => m.provider === selectedProvider) ?? data.mocks[0] ?? null;

  async function updateMockConfig(
    provider: string,
    patch: Record<string, unknown>,
    message: string,
  ) {
    try {
      const res = await fetch("/api/qa/mocks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, ...patch }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to update mock config.");
      onNotify("ok", message);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    }
  }

  async function sendProbe(faultOverride?: MockFaultMode) {
    if (!selected) return;
    setSending(true);
    try {
      const res = await fetch(`/api/qa/mock/${selected.provider}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          faultOverride,
          idempotencyKey: idempotencyKey.trim() || undefined,
          payload: {
            reference: "QA-PROBE-1001",
            timestamp: new Date().toISOString(),
          },
        }),
      });
      const json = await res.json();
      setLastResponse(json);
      onNotify(
        json.ok ? "ok" : "info",
        `${selected.provider} returned HTTP ${json.httpStatus} (${json.trace?.faultMode ?? "OK"}).`,
      );
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>External API Integrations &amp; Stateful Mock Gateway ({data.mocks.length} providers)</h3>
            <p className="qa-muted">
              Transparently classifies every integration as Real Production, Official Sandbox, Mock Simulated, or Unimplemented. Supports all 11 fault modes, HMAC-SHA256 verification, SSRF blocking, and idempotency deduplication.
            </p>
          </div>
          {selected && (
            <button
              type="button"
              className="ws-btn ws-btn-primary"
              disabled={busyAction !== null}
              onClick={() =>
                onRunTest(
                  { action: "api_integration", provider: selected.provider },
                  `API Fault Matrix — ${selected.provider}`,
                )
              }
            >
              <Play size={14} aria-hidden="true" />
              <span>Run Full Fault Matrix ({selected.provider})</span>
            </button>
          )}
        </div>

        <div className="qa-table-wrap">
          <table className="qa-table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Category</th>
                <th>Classification</th>
                <th>Active Fault Mode</th>
                <th>Calls (Fail)</th>
                <th>Control</th>
              </tr>
            </thead>
            <tbody>
              {data.mocks.map((m) => (
                <tr
                  key={m.id}
                  className={selected?.provider === m.provider ? "qa-row-selected" : ""}
                >
                  <td>
                    <div className="qa-cell-title">{m.name}</div>
                    <div className="qa-cell-sub qa-mono">
                      {m.endpointPath} · {m.authMethod}
                    </div>
                  </td>
                  <td className="qa-mono">{m.category}</td>
                  <td>
                    <span className={`qa-status-label ${toneClassForStatus(m.classification)}`}>
                      {m.classification.replaceAll("_", " ")}
                    </span>
                    {m.sandboxEnvVar ? (
                      <div className="qa-cell-sub qa-mono">{m.sandboxEnvVar}</div>
                    ) : null}
                  </td>
                  <td>
                    <select
                      className="ws-select qa-select-compact"
                      aria-label={`Fault mode for ${m.provider}`}
                      value={m.activeFaultMode}
                      onChange={(e) =>
                        updateMockConfig(
                          m.provider,
                          {
                            activeFaultMode: e.target.value,
                            downtimeRequestsRemaining: e.target.value === "RECOVERY" ? 2 : 0,
                          },
                          `Set ${m.provider} fault mode to ${e.target.value}.`,
                        )
                      }
                    >
                      {FAULT_MODES.map((fm) => (
                        <option key={fm} value={fm}>
                          {fm}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="qa-num">
                    {m.totalCalls} ({m.failedCalls})
                  </td>
                  <td>
                    <div className="qa-row-actions">
                      <button
                        type="button"
                        className="ws-btn"
                        onClick={() => setSelectedProvider(m.provider)}
                      >
                        <Plug size={13} aria-hidden="true" />
                        <span>Inspect</span>
                      </button>
                      <button
                        type="button"
                        className="ws-btn"
                        onClick={() =>
                          updateMockConfig(
                            m.provider,
                            { isProviderDown: !m.isProviderDown },
                            `${m.provider} ${!m.isProviderDown ? "marked DOWN" : "restored UP"}.`,
                          )
                        }
                      >
                        {m.isProviderDown ? "Restore UP" : "Simulate Down"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected && (
        <section className="qa-panel">
          <div className="qa-panel-head">
            <div>
              <h3>Live Probe &amp; Trace Log — {selected.name}</h3>
              <p className="qa-muted">
                Request format: {selected.requestFormat} · Response: {selected.responseFormat}
              </p>
            </div>
            <button
              type="button"
              className="ws-btn"
              onClick={() =>
                updateMockConfig(
                  selected.provider,
                  { resetTraces: true },
                  `Cleared traces and idempotency keys for ${selected.provider}.`,
                )
              }
            >
              <RefreshCw size={13} aria-hidden="true" />
              <span>Clear Traces</span>
            </button>
          </div>

          <div className="qa-probe-bar">
            <label className="qa-field">
              <span>Idempotency Key (send twice to verify deduplication)</span>
              <input
                className="ws-input"
                value={idempotencyKey}
                onChange={(e) => setIdempotencyKey(e.target.value)}
              />
            </label>
            <div className="qa-probe-actions">
              <button
                type="button"
                className="ws-btn ws-btn-primary"
                disabled={sending}
                onClick={() => sendProbe()}
              >
                <Send size={14} aria-hidden="true" />
                <span>{sending ? "Sending..." : `Send (${selected.activeFaultMode})`}</span>
              </button>
              <button
                type="button"
                className="ws-btn"
                disabled={sending}
                onClick={() => sendProbe("RATE_LIMIT")}
              >
                Inject 429
              </button>
              <button
                type="button"
                className="ws-btn"
                disabled={sending}
                onClick={() => sendProbe("SERVER_ERROR")}
              >
                Inject 500
              </button>
            </div>
          </div>

          {lastResponse && (
            <pre className="qa-code-block">{JSON.stringify(lastResponse, null, 2)}</pre>
          )}

          {selected.recentTraces.length > 0 && (
            <div className="qa-table-wrap">
              <table className="qa-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Fault Mode</th>
                    <th>HTTP</th>
                    <th>Latency</th>
                    <th>Idempotency Key</th>
                    <th>Response Preview</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.recentTraces.slice(0, 10).map((t) => (
                    <tr key={t.id}>
                      <td className="qa-nowrap">{formatShortTime(t.timestamp)}</td>
                      <td className="qa-mono">{t.faultMode}</td>
                      <td className={`qa-num ${t.ok ? "qa-text-ok" : "qa-text-crit"}`}>
                        {t.httpStatus}
                      </td>
                      <td className="qa-num">{formatMs(t.latencyMs)}</td>
                      <td className="qa-mono">{t.idempotencyKey || "—"}</td>
                      <td className="qa-mono qa-truncate-cell">{t.responsePreview}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function QaWorkflowsPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const wfRuns = data.executions.filter((e) => e.category === "WORKFLOW");

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Event-Driven Logistics Workflow Testing ({data.catalogs.workflowTriggers.length} triggers)</h3>
            <p className="qa-muted">
              Verifies operational triggers, downstream agent/exception creation, audit trails, and simultaneous multi-event concurrency bursts inside your isolated sandbox.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                {
                  action: "workflow",
                  workflowTriggerId: "simultaneous_multi_event",
                  sandboxId: activeSandboxId,
                },
                "Simultaneous Multi-Event Workflow Burst",
              )
            }
          >
            <Zap size={14} aria-hidden="true" />
            <span>Run Simultaneous Multi-Event Burst</span>
          </button>
        </div>

        <div className="qa-cards-grid">
          {data.catalogs.workflowTriggers.map((wf) => {
            const latest = wfRuns.find((e) => e.suiteKey === `workflow:${wf.id}`);
            return (
              <article key={wf.id} className="qa-card">
                <div className="qa-card-head">
                  <span className="qa-mono">{wf.id}</span>
                  <span
                    className={`qa-status-label ${toneClassForStatus(latest?.status ?? "NOT_TESTED")}`}
                  >
                    {latest?.status ?? "NOT TESTED"}
                  </span>
                </div>
                <h4>{wf.label}</h4>
                <p className="qa-muted">{wf.description}</p>
                {latest && (
                  <div className="qa-meta-row">
                    <span>
                      {latest.passedSteps}/{latest.totalSteps} checks passed
                    </span>
                    <span>·</span>
                    <span>{formatMs(latest.durationMs)}</span>
                  </div>
                )}
                <button
                  type="button"
                  className="ws-btn qa-card-cta"
                  disabled={busyAction !== null}
                  onClick={() =>
                    onRunTest(
                      {
                        action: "workflow",
                        workflowTriggerId: wf.id as WorkflowTriggerId,
                        sandboxId: activeSandboxId,
                      },
                      `Workflow — ${wf.label}`,
                    )
                  }
                >
                  <Workflow size={14} aria-hidden="true" />
                  <span>Trigger Workflow Test</span>
                </button>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
