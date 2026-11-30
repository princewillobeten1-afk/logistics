import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { loadQaState, recordQaAdminAudit, saveBugRecord } from "@/lib/qa/store";
import type { BugReportRecord, BugSeverity, TestCategory } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  const state = await loadQaState();
  const severity = req.nextUrl.searchParams.get("severity");
  const status = req.nextUrl.searchParams.get("status");

  let bugs = state.bugs;
  if (severity && severity !== "ALL") {
    bugs = bugs.filter((b) => b.severity === severity);
  }
  if (status && status !== "ALL") {
    bugs = bugs.filter((b) => b.status === status);
  }

  return NextResponse.json({ ok: true, bugs });
}

export async function POST(req: NextRequest) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const errorMessage = typeof body.errorMessage === "string" ? body.errorMessage.trim() : "";
  if (title.length < 3 || errorMessage.length < 3) {
    return NextResponse.json(
      { ok: false, error: "Bug title and error message are required." },
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const bug: BugReportRecord = {
    id: `bug-${randomUUID().slice(0, 8)}`,
    executionId: typeof body.executionId === "string" ? body.executionId : "manual",
    stepId: null,
    scenarioId: typeof body.scenarioId === "string" ? body.scenarioId : null,
    sandboxId: typeof body.sandboxId === "string" ? body.sandboxId : null,
    category: (typeof body.category === "string" ? body.category : "CUSTOM_SCENARIO") as TestCategory,
    failedComponent:
      typeof body.failedComponent === "string" && body.failedComponent.trim()
        ? body.failedComponent.trim()
        : "Manual QA Finding",
    title,
    errorMessage,
    logs: Array.isArray(body.logs) ? body.logs.map(String) : [errorMessage],
    stackTrace: null,
    apiResponse: null,
    expectedResult:
      typeof body.expectedResult === "string" && body.expectedResult.trim()
        ? body.expectedResult.trim()
        : "Expected system behavior",
    actualResult:
      typeof body.actualResult === "string" && body.actualResult.trim()
        ? body.actualResult.trim()
        : errorMessage,
    severity: (typeof body.severity === "string" ? body.severity : "HIGH") as BugSeverity,
    status: "NEW",
    environment: process.env.DATABASE_URL ? "PostgreSQL Isolated Sandbox" : "Local Isolated Sandbox",
    suggestedInvestigation:
      typeof body.suggestedInvestigation === "string" && body.suggestedInvestigation.trim()
        ? body.suggestedInvestigation.trim()
        : "Reproduce in isolated sandbox and verify fix via automated retest.",
    retestSuiteKey:
      typeof body.retestSuiteKey === "string" && body.retestSuiteKey.trim()
        ? body.retestSuiteKey.trim()
        : "operations:scenario_a_delivery",
    retestParams:
      body.retestParams && typeof body.retestParams === "object"
        ? (body.retestParams as Record<string, unknown>)
        : { action: "operations", operationScenarioId: "scenario_a_delivery" },
    verifiedRetestExecutionId: null,
    verifiedRetestAt: null,
    notes: typeof body.notes === "string" ? body.notes : "",
    createdAt: now,
    updatedAt: now,
  };

  await saveBugRecord(bug);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "BUG_REPORT_CREATED",
    targetType: "BUG_REPORT",
    targetId: bug.id,
    detail: `Logged manual QA bug "${bug.title}" (${bug.severity}).`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true, bug }, { status: 201 });
}
