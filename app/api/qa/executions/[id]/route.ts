import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { cancelQaExecution, executeQaTestRun, type LaunchExecutionInput } from "@/lib/qa/execution-engine";
import { loadQaState } from "@/lib/qa/store";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const state = await loadQaState();
  const execution = state.executions.find((e) => e.id === id);
  if (!execution) {
    return NextResponse.json({ ok: false, error: "Execution not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, execution });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: { command?: "cancel" | "retry" } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (body.command === "cancel") {
    const execution = await cancelQaExecution({
      executionId: id,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      origin: auth.origin,
    });
    if (!execution) {
      return NextResponse.json({ ok: false, error: "Execution not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true, execution });
  }

  if (body.command === "retry") {
    const state = await loadQaState();
    const prev = state.executions.find((e) => e.id === id);
    if (!prev) {
      return NextResponse.json({ ok: false, error: "Execution not found." }, { status: 404 });
    }
    const snap = prev.configSnapshot as Partial<LaunchExecutionInput>;
    try {
      const result = await executeQaTestRun({
        action: snap.action ?? "operations",
        sandboxId: prev.sandboxId,
        scenarioId: prev.scenarioId,
        operationScenarioId: snap.operationScenarioId,
        agentId: snap.agentId,
        provider: snap.provider,
        workflowTriggerId: snap.workflowTriggerId,
        loadProfileId: snap.loadProfileId,
        regressionSuites: snap.regressionSuites,
        executionMode: prev.executionMode,
        triggerType: "RETEST",
        actorEmail: auth.user.email,
        actorRole: auth.user.role,
        origin: auth.origin,
      });
      return NextResponse.json({ ok: true, ...result });
    } catch (err) {
      return NextResponse.json(
        { ok: false, error: err instanceof Error ? err.message : "Retry failed." },
        { status: 400 },
      );
    }
  }

  return NextResponse.json(
    { ok: false, error: "Command must be 'cancel' or 'retry'." },
    { status: 400 },
  );
}
