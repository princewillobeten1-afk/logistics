import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { invokeStatefulMockProvider } from "@/lib/qa/assurance-engine";
import { recordQaAdminAudit } from "@/lib/qa/store";
import type { MockFaultMode } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { provider } = await context.params;
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  try {
    const result = await invokeStatefulMockProvider({
      provider,
      method: "POST",
      faultOverride:
        typeof body.faultOverride === "string"
          ? (body.faultOverride as MockFaultMode)
          : undefined,
      idempotencyKey:
        typeof body.idempotencyKey === "string"
          ? body.idempotencyKey
          : req.headers.get("idempotency-key"),
      payload:
        body.payload && typeof body.payload === "object"
          ? (body.payload as Record<string, unknown>)
          : body,
    });

    await recordQaAdminAudit({
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      action: "MOCK_PROVIDER_INVOKED",
      targetType: "MOCK_ENDPOINT",
      targetId: provider,
      detail: `Invoked ${provider} mock gateway -> HTTP ${result.httpStatus} (${result.trace.faultMode}, ${result.trace.latencyMs}ms).`,
      origin: auth.origin,
    });

    return NextResponse.json(
      {
        ok: result.ok,
        httpStatus: result.httpStatus,
        provider: result.endpoint.provider,
        classification: result.endpoint.classification,
        response: result.body,
        trace: result.trace,
        endpoint: result.endpoint,
      },
      { status: 200 },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: msg }, { status: 404 });
  }
}
