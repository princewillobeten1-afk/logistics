import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { loadQaState, recordQaAdminAudit, saveScenarioRecord } from "@/lib/qa/store";
import type { BusinessCategory, TestCategory, TestScenarioRecord } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  const state = await loadQaState();
  return NextResponse.json({ ok: true, scenarios: state.scenarios });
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

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 3) {
    return NextResponse.json(
      { ok: false, error: "Scenario name must be at least 3 characters." },
      { status: 400 },
    );
  }

  const now = new Date().toISOString();
  const toList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.map((x) => String(x).trim()).filter(Boolean)
      : typeof val === "string"
        ? val
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];

  const scenario: TestScenarioRecord = {
    id: `scn-custom-${randomUUID().slice(0, 8)}`,
    name,
    description:
      typeof body.description === "string" && body.description.trim()
        ? body.description.trim()
        : "Custom logistics QA verification scenario.",
    category: (typeof body.category === "string" ? body.category : "CUSTOM_SCENARIO") as TestCategory,
    suiteGroup:
      typeof body.suiteGroup === "string" && body.suiteGroup.trim()
        ? body.suiteGroup.trim()
        : "Custom QA Suite",
    businessType: (typeof body.businessType === "string" ? body.businessType : "ANY") as
      | BusinessCategory
      | "ANY",
    initialConditions:
      typeof body.initialConditions === "string" ? body.initialConditions.trim() : "Active isolated sandbox.",
    requiredTestData: toList(body.requiredTestData),
    executionSteps: toList(body.executionSteps),
    expectedOutcome:
      typeof body.expectedOutcome === "string" && body.expectedOutcome.trim()
        ? body.expectedOutcome.trim()
        : "All scenario assertions pass without errors.",
    assertions: toList(body.assertions),
    actionKey:
      typeof body.actionKey === "string" && body.actionKey.trim()
        ? body.actionKey.trim()
        : "operations:scenario_a_delivery",
    actionParams:
      body.actionParams && typeof body.actionParams === "object"
        ? (body.actionParams as Record<string, unknown>)
        : {},
    scheduleCron:
      typeof body.scheduleCron === "string" && body.scheduleCron.trim()
        ? body.scheduleCron.trim()
        : null,
    lastStatus: "NOT_TESTED",
    lastExecutionId: null,
    lastExecutedAt: null,
    actualOutcome: null,
    isBuiltIn: false,
    createdBy: auth.user.email,
    createdAt: now,
    updatedAt: now,
  };

  await saveScenarioRecord(scenario);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "SCENARIO_CREATED",
    targetType: "TEST_SCENARIO",
    targetId: scenario.id,
    detail: `Created test scenario "${scenario.name}" mapped to ${scenario.actionKey}.`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true, scenario }, { status: 201 });
}
