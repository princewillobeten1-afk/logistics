import { NextRequest, NextResponse } from "next/server";
import { claimDistributedWebhookReplay } from "@/lib/distributed-guard";
import { resolvePublicOrigin } from "@/lib/request-origin";
import {
  finalizeVoiceCallOutcome,
  getTwilioVoiceConfigInternal,
  getVoiceCallById,
  getVoiceCallByTwilioSid,
  verifyTwilioSignature,
} from "@/lib/voice-agent";
import { resolveOrgByWebhookToken } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

async function parseFormParams(req: NextRequest): Promise<Record<string, string>> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/x-www-form-urlencoded")) {
    const raw = await req.text();
    const params = new URLSearchParams(raw);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }
  try {
    const json = (await req.json()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(json)) {
      if (v != null) out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

export async function POST(req: NextRequest) {
  const workspaceToken = req.nextUrl.searchParams.get("workspace")?.trim() || null;
  const callIdParam = req.nextUrl.searchParams.get("callId")?.trim() || null;

  if (!workspaceToken) {
    return NextResponse.json(
      { error: "Workspace webhook token is required." },
      { status: 401 },
    );
  }

  const org = await resolveOrgByWebhookToken(workspaceToken);
  if (!org) {
    return NextResponse.json({ error: "Unknown workspace." }, { status: 403 });
  }

  const formParams = await parseFormParams(req);
  const cfg = await getTwilioVoiceConfigInternal(org.id);
  if (!cfg.authToken) {
    return NextResponse.json(
      { error: "Twilio auth token not configured." },
      { status: 503 },
    );
  }

  const isHttps =
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https";
  const publicBase = resolvePublicOrigin(req.headers, isHttps).replace(/\/+$/, "");
  const fullUrl = `${publicBase}${req.nextUrl.pathname}${req.nextUrl.search}`;
  const sig = req.headers.get("x-twilio-signature");

  const valid =
    verifyTwilioSignature(cfg.authToken, fullUrl, formParams, sig) ||
    verifyTwilioSignature(cfg.authToken, req.url, formParams, sig);

  if (!valid) {
    return NextResponse.json({ error: "Invalid Twilio request signature." }, { status: 403 });
  }

  const callSid = formParams.CallSid?.trim() || null;
  const callStatus = (formParams.CallStatus ?? "").trim().toLowerCase();
  const durationSec = Number(formParams.CallDuration ?? 0) || 0;

  const call =
    (callIdParam ? await getVoiceCallById(org.id, callIdParam) : null) ??
    (callSid ? await getVoiceCallByTwilioSid(org.id, callSid) : null);

  if (!call) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  if (["completed", "failed", "busy", "no-answer", "canceled"].includes(callStatus)) {
    const replay = await claimDistributedWebhookReplay(
      org.id,
      "TWILIO_STATUS",
      `${call.id}:${callStatus}`,
    );
    if (!replay.fresh) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    const finalStatus = callStatus === "completed" ? "COMPLETED" : "FAILED";
    await finalizeVoiceCallOutcome(org.id, call.id, {
      transcript: call.transcript,
      durationSec,
      actor: "twilio-status-webhook",
      status: finalStatus,
    });
  }

  return NextResponse.json({ ok: true });
}
