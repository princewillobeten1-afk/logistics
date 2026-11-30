import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { loadQaState, recordQaAdminAudit, saveMockEndpointRecord } from "@/lib/qa/store";
import type { MockFaultMode } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

const ALLOWED_FAULTS: MockFaultMode[] = [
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

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  const state = await loadQaState();
  return NextResponse.json({ ok: true, mocks: state.mocks });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const provider = typeof body.provider === "string" ? body.provider.trim() : "";
  if (!provider) {
    return NextResponse.json({ ok: false, error: "Provider identifier is required." }, { status: 400 });
  }

  const state = await loadQaState();
  const endpoint = state.mocks.find((m) => m.provider === provider || m.id === provider);
  if (!endpoint) {
    return NextResponse.json({ ok: false, error: `Unknown provider "${provider}".` }, { status: 404 });
  }

  const nextFault =
    typeof body.activeFaultMode === "string" &&
    ALLOWED_FAULTS.includes(body.activeFaultMode as MockFaultMode)
      ? (body.activeFaultMode as MockFaultMode)
      : endpoint.activeFaultMode;

  const updated = {
    ...endpoint,
    activeFaultMode: nextFault,
    simulatedLatencyMs:
      typeof body.simulatedLatencyMs === "number"
        ? Math.max(0, Math.min(2000, Math.round(body.simulatedLatencyMs)))
        : endpoint.simulatedLatencyMs,
    isProviderDown:
      typeof body.isProviderDown === "boolean" ? body.isProviderDown : endpoint.isProviderDown,
    downtimeRequestsRemaining:
      typeof body.downtimeRequestsRemaining === "number"
        ? Math.max(0, Math.min(20, Math.round(body.downtimeRequestsRemaining)))
        : endpoint.downtimeRequestsRemaining,
    recentTraces: body.resetTraces === true ? [] : endpoint.recentTraces,
    seenIdempotencyKeys: body.resetTraces === true ? [] : endpoint.seenIdempotencyKeys,
  };

  await saveMockEndpointRecord(updated);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "MOCK_ENDPOINT_CONFIGURED",
    targetType: "MOCK_ENDPOINT",
    targetId: updated.provider,
    detail: `Configured ${updated.provider}: fault=${updated.activeFaultMode}, latency=${updated.simulatedLatencyMs}ms, down=${updated.isProviderDown}.`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true, endpoint: updated });
}
