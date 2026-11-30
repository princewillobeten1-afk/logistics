import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import {
  deleteScenarioRecord,
  loadQaState,
  recordQaAdminAudit,
  saveScenarioRecord,
} from "@/lib/qa/store";
import type { BusinessCategory, TestCategory, TestScenarioRecord } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const state = await loadQaState();
  const existing = state.scenarios.find((s) => s.id === id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Scenario not found." }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const now = new Date().toISOString();

  if (body.operation === "duplicate") {
    const copy: TestScenarioRecord = {
      ...existing,
      id: `scn-copy-${randomUUID().slice(0, 8)}`,
      name: `${existing.name} (Copy)`,
      lastStatus: "NOT_TESTED",
      lastExecutionId: null,
      lastExecutedAt: null,
      actualOutcome: null,
      isBuiltIn: false,
      createdBy: auth.user.email,
      createdAt: now,
      updatedAt: now,
    };
    await saveScenarioRecord(copy);
    await recordQaAdminAudit({
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      action: "SCENARIO_DUPLICATED",
      targetType: "TEST_SCENARIO",
      targetId: copy.id,
      detail: `Duplicated scenario "${existing.name}" into "${copy.name}".`,
      origin: auth.origin,
    });
    return NextResponse.json({ ok: true, scenario: copy }, { status: 201 });
  }

  const toList = (val: unknown, fallback: string[]): string[] =>
    Array.isArray(val)
      ? val.map((x) => String(x).trim()).filter(Boolean)
      : typeof val === "string"
        ? val
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean)
        : fallback;

  const updated: TestScenarioRecord = {
    ...existing,
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name,
    description:
      typeof body.description === "string" ? body.description.trim() : existing.description,
    category: (typeof body.category === "string" ? body.category : existing.category) as TestCategory,
    suiteGroup:
      typeof body.suiteGroup === "string" && body.suiteGroup.trim()
        ? body.suiteGroup.trim()
        : existing.suiteGroup,
    businessType: (typeof body.businessType === "string"
      ? body.businessType
      : existing.businessType) as BusinessCategory | "ANY",
    initialConditions:
      typeof body.initialConditions === "string"
        ? body.initialConditions.trim()
        : existing.initialConditions,
    requiredTestData: toList(body.requiredTestData, existing.requiredTestData),
    executionSteps: toList(body.executionSteps, existing.executionSteps),
    expectedOutcome:
      typeof body.expectedOutcome === "string" && body.expectedOutcome.trim()
        ? body.expectedOutcome.trim()
        : existing.expectedOutcome,
    assertions: toList(body.assertions, existing.assertions),
    actionKey:
      typeof body.actionKey === "string" && body.actionKey.trim()
        ? body.actionKey.trim()
        : existing.actionKey,
    scheduleCron:
      body.scheduleCron === null
        ? null
        : typeof body.scheduleCron === "string"
          ? body.scheduleCron.trim() || null
          : existing.scheduleCron,
    updatedAt: now,
  };

  await saveScenarioRecord(updated);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "SCENARIO_UPDATED",
    targetType: "TEST_SCENARIO",
    targetId: updated.id,
    detail: `Updated test scenario "${updated.name}".`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true, scenario: updated });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const state = await loadQaState();
  const existing = state.scenarios.find((s) => s.id === id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Scenario not found." }, { status: 404 });
  }
  if (existing.isBuiltIn) {
    return NextResponse.json(
      { ok: false, error: "Built-in verification scenarios cannot be deleted. Duplicate to customize." },
      { status: 400 },
    );
  }

  await deleteScenarioRecord(id);
  await recordQaAdminAudit({
    actorEmail: auth.user.email,
    actorRole: auth.user.role,
    action: "SCENARIO_DELETED",
    targetType: "TEST_SCENARIO",
    targetId: id,
    detail: `Deleted custom scenario "${existing.name}".`,
    origin: auth.origin,
  });

  return NextResponse.json({ ok: true });
}
