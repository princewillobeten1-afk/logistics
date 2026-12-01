import test from "node:test";
import assert from "node:assert/strict";
import { CORE_AGENTS } from "@/lib/agents/catalog";
import { signUp } from "@/lib/auth";
import { filterCommandItems } from "@/lib/command-palette";
import { recordAudit } from "@/lib/audit";
import { resetLocalStoreForTests } from "@/lib/db";
import {
  assertSandboxSlug,
  DEFAULT_PLATFORM_OWNER_EMAIL,
  evaluatePlatformAdminAccess,
  resolvePostAuthRedirect,
} from "./admin-guard";
import { discoverRealAgentsWithTelemetry } from "./ai-eval-engine";
import { invokeStatefulMockProvider, REGRESSION_SUITES } from "./assurance-engine";
import { diagnoseFailure } from "./diagnostics";
import { getPlatformOwnerTelemetry } from "./platform-telemetry";
import {
  BUSINESS_CATEGORIES,
  BUSINESS_TEMPLATES,
  createSimulatedBusiness,
  deleteSimulatedBusiness,
  duplicateSimulatedBusiness,
  resetSimulatedBusiness,
  setSimulatedBusinessStatus,
} from "./business-engine";
import { executeQaTestRun } from "./execution-engine";
import {
  computeProductionReadiness,
  computeQaDashboardSummary,
  loadQaState,
  resetQaStoreForTests,
  saveBugRecord,
  validateBugStatusTransition,
} from "./store";
import type { BugReportRecord } from "./types";

test("Platform admin guard restricts Platform Builder tools to owner email + PLATFORM_ADMIN_EMAILS", () => {
  const prev = process.env.PLATFORM_ADMIN_EMAILS;
  try {
    // 1. Even with PLATFORM_ADMIN_EMAILS unset, customer ADMINs MUST be blocked!
    delete process.env.PLATFORM_ADMIN_EMAILS;

    const unauth = evaluatePlatformAdminAccess(null);
    assert.equal(unauth.allowed, false);

    const customerAdminUnset = evaluatePlatformAdminAccess({
      email: "tenant-admin@customer.com",
      role: "ADMIN",
    });
    assert.equal(customerAdminUnset.allowed, false);

    const ownerNonAdminRole = evaluatePlatformAdminAccess({
      email: DEFAULT_PLATFORM_OWNER_EMAIL,
      role: "DISPATCHER",
    });
    assert.equal(ownerNonAdminRole.allowed, false);

    const defaultOwnerAllowed = evaluatePlatformAdminAccess({
      email: "PrincewillObeten1@gmail.com",
      role: "ADMIN",
    });
    assert.equal(defaultOwnerAllowed.allowed, true);
    assert.equal(defaultOwnerAllowed.allowlistConfigured, true);

    assert.equal(
      resolvePostAuthRedirect({ email: DEFAULT_PLATFORM_OWNER_EMAIL, role: "ADMIN" }, "/"),
      "/platform-admin",
    );
    assert.equal(
      resolvePostAuthRedirect({ email: "tenant-admin@customer.com", role: "ADMIN" }, "/"),
      "/",
    );
    assert.equal(
      resolvePostAuthRedirect({ email: DEFAULT_PLATFORM_OWNER_EMAIL, role: "ADMIN" }, "/shipments"),
      "/shipments",
    );

    // 2. With PLATFORM_ADMIN_EMAILS configured, both default owner and extra allowlisted admins pass,
    // while customer workspace admins remain strictly blocked.
    process.env.PLATFORM_ADMIN_EMAILS = "ops-admin@logisops.io, qa-lead@logisops.io";

    const nonListedAdmin = evaluatePlatformAdminAccess({
      email: "tenant-admin@customer.com",
      role: "ADMIN",
    });
    assert.equal(nonListedAdmin.allowed, false);

    const allowedExtraAdmin = evaluatePlatformAdminAccess({
      email: "QA-Lead@logisops.io",
      role: "ADMIN",
    });
    assert.equal(allowedExtraAdmin.allowed, true);

    const ownerStillAllowed = evaluatePlatformAdminAccess({
      email: DEFAULT_PLATFORM_OWNER_EMAIL,
      role: "ADMIN",
    });
    assert.equal(ownerStillAllowed.allowed, true);
  } finally {
    if (prev === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = prev;
  }
});

test("Command palette hides owner-only routes from customer admins and operators", () => {
  const customerVisible = filterCommandItems("", undefined, { isPlatformAdmin: false });
  assert.equal(
    customerVisible.some(
      (i) =>
        i.href === "/platform-admin" ||
        i.href === "/qa-centre" ||
        i.href === "/simulation",
    ),
    false,
  );

  const ownerVisible = filterCommandItems("", undefined, { isPlatformAdmin: true });
  assert.equal(ownerVisible.some((i) => i.href === "/platform-admin"), true);
  assert.equal(ownerVisible.some((i) => i.href === "/qa-centre"), true);
  assert.equal(ownerVisible.some((i) => i.href === "/simulation"), true);
});

test("Production isolation boundary hard-blocks any non-sandbox workspace slug", () => {
  assert.throws(() => assertSandboxSlug("acme-logistics-prod", "reset"), /Production isolation guard/);
  assert.throws(() => assertSandboxSlug("sim-sandbox-legacy", "purge"), /Production isolation guard/);
  assert.doesNotThrow(() => assertSandboxSlug("sim-sandbox-qa-abc12345", "reset"));
});

test("Initial QA state contains zero fabricated passing runs and NOT_READY verdict", async () => {
  resetQaStoreForTests();
  const state = await loadQaState();
  const summary = computeQaDashboardSummary(state);
  const readiness = computeProductionReadiness(state);

  assert.equal(summary.totalExecuted, 0);
  assert.equal(summary.passed, 0);
  assert.equal(summary.failed, 0);
  assert.equal(readiness.verdict, "NOT_READY");
  assert.equal(BUSINESS_TEMPLATES.length, 8);
  assert.equal(BUSINESS_CATEGORIES.length, 12);
  assert.equal(discoverRealAgentsWithTelemetry(state.executions).length, CORE_AGENTS.length);
  assert.equal(CORE_AGENTS.length, 16);
});

test("Simulated Business lifecycle: create, pause/resume, duplicate, reset, and purge", async () => {
  resetQaStoreForTests();
  const created = await createSimulatedBusiness({
    config: { templateId: "small_courier" },
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });

  assert.ok(created.orgSlug.startsWith("sim-sandbox-qa-"));
  assert.equal(created.status, "ACTIVE");
  assert.ok(created.counts.warehouses >= 1);
  assert.ok(created.counts.shipments >= 1);

  const paused = await setSimulatedBusinessStatus({
    businessId: created.id,
    status: "PAUSED",
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(paused.status, "PAUSED");

  const resumed = await setSimulatedBusinessStatus({
    businessId: created.id,
    status: "ACTIVE",
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(resumed.status, "ACTIVE");

  const cloned = await duplicateSimulatedBusiness({
    businessId: created.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.notEqual(cloned.orgId, created.orgId);
  assert.ok(cloned.orgSlug.startsWith("sim-sandbox-qa-"));

  const reset = await resetSimulatedBusiness({
    businessId: created.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.ok(reset.lastResetAt);

  await deleteSimulatedBusiness({
    businessId: cloned.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  await deleteSimulatedBusiness({
    businessId: created.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });

  const finalState = await loadQaState();
  assert.equal(finalState.businesses.length, 0);
});

test("Logistics Operations Scenarios A-G, AI Agent, Orchestrator, Security, DB Integrity, Workflow, Performance & Regression execute cleanly", async () => {
  resetQaStoreForTests();
  const sandbox = await createSimulatedBusiness({
    config: { templateId: "medium_logistics" },
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });

  const scenarioIds = [
    "scenario_a_delivery",
    "scenario_b_breakdown",
    "scenario_c_shortage",
    "scenario_d_delay",
    "scenario_e_carrier_failure",
    "scenario_f_international_freight",
    "scenario_g_concurrent_ops",
  ] as const;

  for (const operationScenarioId of scenarioIds) {
    const res = await executeQaTestRun({
      action: "operations",
      operationScenarioId,
      sandboxId: sandbox.id,
      actorEmail: "qa-admin@logisops.io",
      actorRole: "ADMIN",
    });
    assert.equal(
      res.execution.status,
      "PASSED",
      `Scenario ${operationScenarioId} failed: ${res.execution.summary}`,
    );
  }

  const aiAgentRes = await executeQaTestRun({
    action: "ai_agent",
    agentId: "shipment-management",
    sandboxId: sandbox.id,
    executionMode: "DETERMINISTIC",
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(aiAgentRes.execution.status, "PASSED", aiAgentRes.execution.summary);

  const orchRes = await executeQaTestRun({
    action: "ai_orchestrator",
    sandboxId: sandbox.id,
    executionMode: "DETERMINISTIC",
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(orchRes.execution.status, "PASSED", orchRes.execution.summary);

  const secRes = await executeQaTestRun({
    action: "security",
    sandboxId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(secRes.execution.status, "PASSED", secRes.execution.summary);

  const dbRes = await executeQaTestRun({
    action: "database",
    sandboxId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(dbRes.execution.status, "PASSED", dbRes.execution.summary);

  const wfRes = await executeQaTestRun({
    action: "workflow",
    workflowTriggerId: "simultaneous_multi_event",
    sandboxId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(wfRes.execution.status, "PASSED", wfRes.execution.summary);

  const perfRes = await executeQaTestRun({
    action: "performance",
    loadProfileId: "normal",
    customConcurrency: 3,
    customIterations: 9,
    sandboxId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(perfRes.execution.status, "PASSED", perfRes.execution.summary);
  assert.ok(Number(perfRes.execution.metrics.completedOps) === 9);

  const regRes = await executeQaTestRun({
    action: "regression",
    regressionSuites: ["authentication", "tenant_isolation", "orders", "shipments"],
    sandboxId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
  assert.equal(regRes.execution.status, "PASSED", regRes.execution.summary);

  await deleteSimulatedBusiness({
    businessId: sandbox.id,
    actorEmail: "qa-admin@logisops.io",
    actorRole: "ADMIN",
  });
});

test("Stateful mock API gateway handles fault modes and idempotency deduplication", async () => {
  resetQaStoreForTests();

  const authErr = await invokeStatefulMockProvider({
    provider: "carrier-gateway",
    faultOverride: "AUTH_FAILURE",
  });
  assert.equal(authErr.httpStatus, 401);
  assert.equal(authErr.ok, false);

  const rateErr = await invokeStatefulMockProvider({
    provider: "carrier-gateway",
    faultOverride: "RATE_LIMIT",
  });
  assert.equal(rateErr.httpStatus, 429);

  const first = await invokeStatefulMockProvider({
    provider: "carrier-gateway",
    faultOverride: "SUCCESS",
    idempotencyKey: "test-idem-42",
  });
  assert.equal(first.httpStatus, 200);
  assert.equal(first.body.deduplicated, undefined);

  const duplicate = await invokeStatefulMockProvider({
    provider: "carrier-gateway",
    faultOverride: "SUCCESS",
    idempotencyKey: "test-idem-42",
  });
  assert.equal(duplicate.httpStatus, 200);
  assert.equal(duplicate.body.deduplicated, true);
});

test("Bug verified-retest enforcement and Production Readiness hard blocking gate", async () => {
  resetQaStoreForTests();

  const fakeBug: BugReportRecord = {
    id: "bug-crit-sec",
    executionId: "run-0001",
    stepId: "step-1",
    scenarioId: null,
    sandboxId: null,
    category: "SECURITY",
    failedComponent: "Tenant Isolation",
    title: "Simulated critical tenant leak blocker",
    errorMessage: "Cross-tenant row visible",
    logs: ["Leak check failed"],
    stackTrace: null,
    apiResponse: null,
    expectedResult: "0 leaked rows",
    actualResult: "1 leaked row",
    severity: "CRITICAL",
    status: "NEW",
    environment: "Local Isolated Sandbox",
    suggestedInvestigation: "Check org_id filter",
    retestSuiteKey: "security:full_audit",
    retestParams: { action: "security" },
    verifiedRetestExecutionId: null,
    verifiedRetestAt: null,
    notes: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Must refuse RESOLVED without verifiedRetestExecutionId
  const blocked = validateBugStatusTransition(fakeBug, "RESOLVED");
  assert.equal(blocked.ok, false);

  const allowedWithRetest = validateBugStatusTransition(fakeBug, "RESOLVED", "run-retest-999");
  assert.equal(allowedWithRetest.ok, true);

  // Critical open security bug must force NOT_READY verdict with blockingFailures populated and actionable recommendation
  await saveBugRecord(fakeBug);
  const state = await loadQaState();
  const readiness = computeProductionReadiness(state);
  assert.equal(readiness.verdict, "NOT_READY");
  assert.ok(readiness.blockingFailures.length >= 1);
  assert.ok(
    typeof readiness.blockingFailures[0]?.recommendation === "string" &&
      readiness.blockingFailures[0].recommendation.length > 10,
  );
});

test("Platform Owner Telemetry aggregates real customer signups, auth failures, and excludes sandboxes from signup counts", async () => {
  resetLocalStoreForTests();
  resetQaStoreForTests();

  const custSignup = await signUp(
    {
      companyName: "Northstar Freight Ltd",
      name: "Ada Customer",
      email: "ada@northstarfreight.example",
      password: "CustomerPassword123!",
    },
    { setCookieJar: false },
  );
  assert.equal(custSignup.ok, true);

  // Create an isolated QA sandbox — must count as sandbox, NOT customer signup
  const sandbox = await createSimulatedBusiness({
    config: { templateId: "small_courier" },
    actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
    actorRole: "ADMIN",
  });

  // Record a failed login event
  await recordAudit({
    actor: "bad-actor@northstarfreight.example",
    action: "LOGIN_FAILED",
    orgId: null,
    after: { reason: "Invalid email or password." },
  });

  const telemetry = await getPlatformOwnerTelemetry({
    email: DEFAULT_PLATFORM_OWNER_EMAIL,
    role: "ADMIN",
  });

  assert.equal(telemetry.signups.totalCustomerOrgs, 1);
  assert.equal(telemetry.signups.totalCustomerUsers, 1);
  assert.equal(telemetry.signups.totalSandboxOrgs, 1);
  assert.equal(telemetry.signups.recentSignups[0]?.email, "ada@northstarfreight.example");
  assert.ok(telemetry.failures.failedLogins >= 1);
  assert.ok(
    telemetry.failures.events.some(
      (ev) => ev.source === "AUTH" && ev.actorOrEntity === "bad-actor@northstarfreight.example",
    ),
  );
  assert.equal(
    JSON.stringify(telemetry).includes("password_hash"),
    false,
  );

  await deleteSimulatedBusiness({
    businessId: sandbox.id,
    actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
    actorRole: "ADMIN",
  });
});

test("Expanded 20-module regression catalog and full_site_audit execute cleanly with diagnostic recommendations", async () => {
  resetQaStoreForTests();
  assert.equal(REGRESSION_SUITES.length, 20);

  const diag = diagnoseFailure({
    title: "Customer Support Channel booking gate",
    category: "REGRESSION",
    errorMessage: "Order logged before customer gave cargo and weight",
  });
  assert.ok(diag.recommendation.length > 15);
  assert.ok(diag.fixSteps.length >= 2);
  assert.ok(diag.likelyFiles.length >= 1);

  const sandbox = await createSimulatedBusiness({
    config: { templateId: "medium_logistics" },
    actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
    actorRole: "ADMIN",
  });

  try {
    const newModulesRes = await executeQaTestRun({
      action: "regression",
      regressionSuites: [
        "customer_support_channels",
        "voice_agent",
        "returns_documents",
        "tactics_intelligence",
      ],
      sandboxId: sandbox.id,
      actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
      actorRole: "ADMIN",
    });
    assert.equal(
      newModulesRes.execution.status,
      "PASSED",
      `New regression modules failed: ${JSON.stringify(
        newModulesRes.execution.steps.filter((s) => s.status !== "PASSED"),
      )}`,
    );

    const fullSiteRes = await executeQaTestRun({
      action: "full_site_audit",
      sandboxId: sandbox.id,
      executionMode: "DETERMINISTIC",
      actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
      actorRole: "ADMIN",
    });
    assert.equal(
      fullSiteRes.execution.status,
      "PASSED",
      `full_site_audit failed: ${JSON.stringify(
        fullSiteRes.execution.steps.filter((s) => s.status !== "PASSED"),
      )}`,
    );

    const state = await loadQaState();
    const readiness = computeProductionReadiness(state);
    assert.ok(
      readiness.testedCount >= 10,
      `Expected >=10 readiness dimensions tested after full_site_audit, got ${readiness.testedCount}`,
    );
    assert.equal(readiness.blockingFailures.length, 0);
  } finally {
    await deleteSimulatedBusiness({
      businessId: sandbox.id,
      actorEmail: DEFAULT_PLATFORM_OWNER_EMAIL,
      actorRole: "ADMIN",
    });
  }
});


