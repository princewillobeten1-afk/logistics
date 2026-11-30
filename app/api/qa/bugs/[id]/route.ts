import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { executeQaTestRun, type LaunchExecutionInput } from "@/lib/qa/execution-engine";
import {
  loadQaState,
  recordQaAdminAudit,
  saveBugRecord,
  validateBugStatusTransition,
} from "@/lib/qa/store";
import type { BugSeverity, BugStatus } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES: BugStatus[] = [
  "NEW",
  "INVESTIGATING",
  "IN_PROGRESS",
  "FIXED",
  "RETESTING",
  "RESOLVED",
];

const ALLOWED_SEVERITIES: BugSeverity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const state = await loadQaState();
  const existing = state.bugs.find((b) => b.id === id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Bug report not found." }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const nextStatus = (
    typeof body.status === "string" && ALLOWED_STATUSES.includes(body.status as BugStatus)
      ? body.status
      : existing.status
  ) as BugStatus;

  const nextSeverity = (
    typeof body.severity === "string" && ALLOWED_SEVERITIES.includes(body.severity as BugSeverity)
      ? body.severity
      : existing.severity
  ) as BugSeverity;

  const check = validateBugStatusTransition(existing, nextStatus);
  if (!check.ok) {
    return NextResponse.json({ ok: false, error: check.error }, { status: 409 });
  }

  const updated = {
    ...existing,
    status: nextStatus,
    severity: nextSeverity,
    notes: typeof body.notes === "string" ? body.notes : existing.notes,
    updatedAt: new Date().toISOString(),
  };

  await saveBugRecord(updated);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "BUG_REPORT_UPDATED",
    targetType: "BUG_REPORT",
    targetId: updated.id,
    detail: `Updated bug ${updated.id} status=${updated.status}, severity=${updated.severity}.`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true, bug: updated });
}

/**
 * POST /api/qa/bugs/[id] triggers a verified automated retest execution linked to the bug.
 * Only if the retest execution PASSES does executeQaTestRun transition the bug to RESOLVED
 * with `verifiedRetestExecutionId` stamped.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const state = await loadQaState();
  const bug = state.bugs.find((b) => b.id === id);
  if (!bug) {
    return NextResponse.json({ ok: false, error: "Bug report not found." }, { status: 404 });
  }

  await saveBugRecord({
    ...bug,
    status: "RETESTING",
    updatedAt: new Date().toISOString(),
  });

  const params = bug.retestParams ?? {};
  const action = (typeof params.action === "string" ? params.action : "operations") as LaunchExecutionInput["action"];

  try {
    const result = await executeQaTestRun({
      action,
      sandboxId: bug.sandboxId ?? undefined,
      scenarioId: bug.scenarioId ?? undefined,
      operationScenarioId: params.operationScenarioId as LaunchExecutionInput["operationScenarioId"],
      agentId: params.agentId as LaunchExecutionInput["agentId"],
      provider: typeof params.provider === "string" ? params.provider : undefined,
      workflowTriggerId: params.workflowTriggerId as LaunchExecutionInput["workflowTriggerId"],
      loadProfileId: params.loadProfileId as LaunchExecutionInput["loadProfileId"],
      regressionSuites: Array.isArray(params.regressionSuites)
        ? (params.regressionSuites as LaunchExecutionInput["regressionSuites"])
        : undefined,
      executionMode: (params.executionMode as LaunchExecutionInput["executionMode"]) ?? "DETERMINISTIC",
      triggerType: "RETEST",
      retestBugId: bug.id,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      origin: auth.origin,
    });

    const refreshed = (await loadQaState()).bugs.find((b) => b.id === bug.id) ?? bug;
    return NextResponse.json({
      ok: true,
      execution: result.execution,
      bug: refreshed,
      resolved: refreshed.status === "RESOLVED",
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
