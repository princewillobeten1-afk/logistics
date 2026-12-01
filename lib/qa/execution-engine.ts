import { randomUUID } from "node:crypto";
import type { CoreAgentId } from "@/lib/agents/catalog";
import {
  evaluateIndividualAgent,
  evaluateMultiAgentRecovery,
  evaluateOrchestratorSuite,
} from "./ai-eval-engine";
import {
  REGRESSION_SUITES,
  runApiIntegrationSuite,
  runBrowserUxAudit,
  runDatabaseIntegrityAudit,
  runPerformanceLoadTest,
  runRegressionSuites,
  runSecurityAndIsolationAudit,
  runWorkflowAutomationSuite,
} from "./assurance-engine";
import {
  createSimulatedBusiness,
  getSandboxLiveCounts,
} from "./business-engine";
import { diagnoseFailure } from "./diagnostics";
import { executeLogisticsOperationScenario } from "./operations-engine";
import {
  acquireSandboxLock,
  clearExecutionCancel,
  isExecutionCancelRequested,
  loadQaState,
  recordQaAdminAudit,
  releaseSandboxLock,
  requestExecutionCancel,
  saveBugRecord,
  saveBusinessRecord,
  saveExecutionRecord,
  saveScenarioRecord,
} from "./store";
import type {
  BugReportRecord,
  BugSeverity,
  ExecutionMode,
  LoadTestProfileId,
  LogisticsOperationScenarioId,
  RegressionSuiteId,
  SimulatedBusinessRecord,
  TestCategory,
  TestExecutionRecord,
  TestStepResultRecord,
  WorkflowTriggerId,
} from "./types";

export interface LaunchExecutionInput {
  action:
    | "operations"
    | "ai_agent"
    | "ai_multi_agent"
    | "ai_orchestrator"
    | "api_integration"
    | "workflow"
    | "security"
    | "performance"
    | "database"
    | "browser_ux"
    | "regression"
    | "full_site_audit"
    | "scenario";
  sandboxId?: string | null;
  scenarioId?: string | null;
  operationScenarioId?: LogisticsOperationScenarioId;
  agentId?: CoreAgentId;
  provider?: string;
  workflowTriggerId?: WorkflowTriggerId;
  loadProfileId?: LoadTestProfileId;
  customConcurrency?: number;
  customIterations?: number;
  regressionSuites?: RegressionSuiteId[];
  executionMode?: ExecutionMode;
  triggerType?: TestExecutionRecord["triggerType"];
  retestBugId?: string | null;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}

async function resolveOrProvisionSandbox(
  sandboxId: string | null | undefined,
  actorEmail: string,
  actorRole: string,
  origin?: string | null,
): Promise<SimulatedBusinessRecord> {
  const state = await loadQaState();
  if (sandboxId) {
    const found = state.businesses.find((b) => b.id === sandboxId);
    if (!found) throw new Error(`Simulated business ${sandboxId} not found.`);
    if (found.status === "PAUSED") {
      throw new Error(
        `Simulated business "${found.config.businessName}" is currently PAUSED. Resume it before executing tests.`,
      );
    }
    return found;
  }
  const active = state.businesses.find((b) => b.status === "ACTIVE");
  if (active) return active;

  // Auto-provision a clean isolated default sandbox so tests always run against real isolated data
  return createSimulatedBusiness({
    config: { templateId: "medium_logistics" },
    actorEmail,
    actorRole,
    origin,
  });
}

function enrichStepDiagnostics(step: TestStepResultRecord): TestStepResultRecord {
  if (step.status !== "FAILED") return step;
  if (step.recommendation && step.fixSteps && step.fixSteps.length > 0) return step;
  const advice = diagnoseFailure({
    component: step.component,
    title: step.title,
    errorMessage: step.errorMessage || step.actual,
    expected: step.expected,
    actual: step.actual,
    evidence: step.evidence,
  });
  return {
    ...step,
    recommendation: step.recommendation || advice.recommendation,
    fixSteps: step.fixSteps?.length ? step.fixSteps : advice.fixSteps,
    likelyFiles: step.likelyFiles?.length ? step.likelyFiles : advice.likelyFiles,
  };
}

function mapActionToMeta(input: LaunchExecutionInput): {
  title: string;
  category: TestCategory;
  suiteKey: string;
  needsSandbox: boolean;
} {
  switch (input.action) {
    case "operations":
      return {
        title: `Logistics Operations — ${input.operationScenarioId ?? "scenario_a_delivery"}`,
        category: "LOGISTICS_OPERATIONS",
        suiteKey: `operations:${input.operationScenarioId ?? "scenario_a_delivery"}`,
        needsSandbox: true,
      };
    case "ai_agent":
      return {
        title: `AI Agent Evaluation — ${input.agentId ?? "shipment-management"}`,
        category: "AI_AGENT",
        suiteKey: `agent:${input.agentId ?? "shipment-management"}`,
        needsSandbox: true,
      };
    case "ai_multi_agent":
      return {
        title: "Multi-Agent Evaluation — Delayed Shipments Recovery Plan",
        category: "AI_AGENT",
        suiteKey: "ai:multi_agent_recovery",
        needsSandbox: true,
      };
    case "ai_orchestrator":
      return {
        title: "AI Orchestrator — Decomposition & Fault Stress Evaluation",
        category: "AI_ORCHESTRATOR",
        suiteKey: "orchestrator:full_evaluation",
        needsSandbox: true,
      };
    case "api_integration":
      return {
        title: `API Integration & Fault Suite — ${input.provider ?? "carrier-gateway"}`,
        category: "API_INTEGRATION",
        suiteKey: `api:${input.provider ?? "carrier-gateway"}`,
        needsSandbox: false,
      };
    case "workflow":
      return {
        title: `Workflow Automation — ${input.workflowTriggerId ?? "new_order_received"}`,
        category: "WORKFLOW",
        suiteKey: `workflow:${input.workflowTriggerId ?? "new_order_received"}`,
        needsSandbox: true,
      };
    case "security":
      return {
        title: "Security & Multi-Tenant Isolation Audit (OWASP API Top 10)",
        category: "SECURITY",
        suiteKey: "security:full_audit",
        needsSandbox: true,
      };
    case "performance":
      return {
        title: `Performance & Load Test — ${(input.loadProfileId ?? "normal").toUpperCase()}`,
        category: "PERFORMANCE",
        suiteKey: `performance:${input.loadProfileId ?? "normal"}`,
        needsSandbox: true,
      };
    case "database":
      return {
        title: "Database Integrity, Foreign Keys & Rollback Audit",
        category: "DATABASE_INTEGRITY",
        suiteKey: "database:full_integrity",
        needsSandbox: true,
      };
    case "browser_ux":
      return {
        title: "Browser & User Experience Verification",
        category: "BROWSER_UX",
        suiteKey: "browser:ux_audit",
        needsSandbox: false,
      };
    case "regression":
      return {
        title: `Regression Suite (${input.regressionSuites?.length || REGRESSION_SUITES.length} modules)`,
        category: "REGRESSION",
        suiteKey: "regression:suite",
        needsSandbox: true,
      };
    case "full_site_audit":
      return {
        title: "Full-Site Production QA Audit (All Core Pillars & 20 Modules)",
        category: "REGRESSION",
        suiteKey: "full_site_audit",
        needsSandbox: true,
      };
    case "scenario":
    default:
      return {
        title: "Custom Scenario Execution",
        category: "CUSTOM_SCENARIO",
        suiteKey: `scenario:${input.scenarioId ?? "custom"}`,
        needsSandbox: true,
      };
  }
}

export async function executeQaTestRun(
  rawInput: LaunchExecutionInput,
): Promise<{ execution: TestExecutionRecord; filedBugs: BugReportRecord[] }> {
  // If launching from Scenario Library, resolve its mapped actionKey
  let input = { ...rawInput };
  let scenarioRecord = null;
  if (input.action === "scenario" && input.scenarioId) {
    const state = await loadQaState();
    scenarioRecord = state.scenarios.find((s) => s.id === input.scenarioId) ?? null;
    if (!scenarioRecord) {
      throw new Error(`Test scenario ${input.scenarioId} not found.`);
    }
    const [prefix, arg] = scenarioRecord.actionKey.split(":");
    if (prefix === "operations") {
      input.action = "operations";
      input.operationScenarioId = (arg as LogisticsOperationScenarioId) || "scenario_a_delivery";
    } else if (prefix === "ai" && arg === "multi_agent_recovery") {
      input.action = "ai_multi_agent";
    } else if (prefix === "orchestrator") {
      input.action = "ai_orchestrator";
    } else if (prefix === "security") {
      input.action = "security";
    } else if (prefix === "database") {
      input.action = "database";
    } else if (prefix === "api") {
      input.action = "api_integration";
      input.provider = arg || "carrier-gateway";
    } else if (prefix === "workflow") {
      input.action = "workflow";
      input.workflowTriggerId = (arg as WorkflowTriggerId) || "new_order_received";
    } else if (prefix === "performance") {
      input.action = "performance";
      input.loadProfileId = (arg as LoadTestProfileId) || "normal";
    } else if (prefix === "browser") {
      input.action = "browser_ux";
    } else if (prefix === "regression") {
      input.action = "regression";
      if (arg && arg !== "suite") {
        input.regressionSuites = [arg as RegressionSuiteId];
      }
    } else {
      input.action = "operations";
      input.operationScenarioId = "scenario_a_delivery";
    }
  }

  // Handle full_site_audit by orchestrating every core pillar sequentially so ALL
  // 14 Production Readiness dimensions record fresh verified evidence in one click.
  if (input.action === "full_site_audit") {
    const startMs = Date.now();
    const sandbox = await resolveOrProvisionSandbox(
      input.sandboxId,
      input.actorEmail,
      input.actorRole,
      input.origin,
    );
    const pillarPlans: Array<{ label: string; req: LaunchExecutionInput }> = [
      {
        label: "Logistics Operations (Scenario A)",
        req: { ...input, action: "operations", operationScenarioId: "scenario_a_delivery", sandboxId: sandbox.id },
      },
      {
        label: "AI Specialist Agent Evaluation",
        req: { ...input, action: "ai_agent", agentId: "shipment-management", sandboxId: sandbox.id },
      },
      {
        label: "AI Orchestrator Stress Suite",
        req: { ...input, action: "ai_orchestrator", sandboxId: sandbox.id },
      },
      {
        label: "API Integrations, HMAC & SSRF",
        req: { ...input, action: "api_integration", provider: "carrier-gateway", sandboxId: sandbox.id },
      },
      {
        label: "Workflow Multi-Event Concurrency",
        req: { ...input, action: "workflow", workflowTriggerId: "simultaneous_multi_event", sandboxId: sandbox.id },
      },
      {
        label: "Security & Multi-Tenant Isolation",
        req: { ...input, action: "security", sandboxId: sandbox.id },
      },
      {
        label: "Database Integrity & Rollback",
        req: { ...input, action: "database", sandboxId: sandbox.id },
      },
      {
        label: "Performance & Load Benchmark",
        req: { ...input, action: "performance", loadProfileId: "normal", sandboxId: sandbox.id },
      },
      {
        label: "Full-Site Browser, Routes & APIs",
        req: { ...input, action: "browser_ux", sandboxId: sandbox.id },
      },
      {
        label: `Full Regression (${REGRESSION_SUITES.length} Modules inc. Support, Voice, Docs & BI)`,
        req: {
          ...input,
          action: "regression",
          regressionSuites: REGRESSION_SUITES.filter((s) => s.id !== "full_site_routes_apis").map((s) => s.id),
          sandboxId: sandbox.id,
        },
      },
    ];

    const summaryExecutionId = `run-${randomUUID().slice(0, 8)}`;
    const startedAt = new Date().toISOString();
    const summarySteps: TestStepResultRecord[] = [];
    const allFiledBugs: BugReportRecord[] = [];
    let order = 1;

    for (const pillar of pillarPlans) {
      const sub = await executeQaTestRun({
        ...pillar.req,
        triggerType: "REGRESSION",
        retestBugId: null,
        scenarioId: null,
      });
      allFiledBugs.push(...sub.filedBugs);
      const firstFail = sub.execution.steps.find((s) => s.status === "FAILED");
      summarySteps.push(
        enrichStepDiagnostics({
          id: `step-${randomUUID().slice(0, 8)}`,
          executionId: summaryExecutionId,
          stepOrder: order++,
          component: pillar.label,
          title: sub.execution.title,
          status: sub.execution.status === "PASSED" ? "PASSED" : "FAILED",
          durationMs: sub.execution.durationMs,
          expected: `All assertions in ${pillar.label} pass cleanly`,
          actual: firstFail ? `${firstFail.title}: ${firstFail.actual}` : sub.execution.summary,
          severityOnFail: firstFail?.severityOnFail ?? "HIGH",
          evidence: {
            pillarExecutionId: sub.execution.id,
            passedSteps: sub.execution.passedSteps,
            totalSteps: sub.execution.totalSteps,
          },
          logs: firstFail?.logs ?? [],
          errorMessage: firstFail?.errorMessage ?? (sub.execution.status === "PASSED" ? null : sub.execution.summary),
          recommendation: firstFail?.recommendation,
          fixSteps: firstFail?.fixSteps,
          likelyFiles: firstFail?.likelyFiles,
        }),
      );
    }

    const passedSteps = summarySteps.filter((s) => s.status === "PASSED").length;
    const failedSteps = summarySteps.filter((s) => s.status === "FAILED").length;
    const completedAt = new Date().toISOString();
    const summaryExecution: TestExecutionRecord = {
      id: summaryExecutionId,
      title: `Full-Site Production QA Audit (${pillarPlans.length} Core Pillars)`,
      category: "REGRESSION",
      suiteKey: "full_site_audit",
      scenarioId: null,
      sandboxId: sandbox.id,
      sandboxOrgId: sandbox.orgId,
      sandboxName: sandbox.config.businessName,
      status: failedSteps > 0 ? "FAILED" : "PASSED",
      executionMode: input.executionMode ?? "DETERMINISTIC",
      triggeredBy: input.actorEmail,
      triggerType: "REGRESSION",
      environment: process.env.DATABASE_URL ? "PostgreSQL Isolated Sandbox" : "Local Isolated Sandbox",
      configSnapshot: { action: "full_site_audit", pillars: pillarPlans.map((p) => p.label) },
      startedAt,
      completedAt,
      durationMs: Math.max(1, Date.now() - startMs),
      totalSteps: summarySteps.length,
      passedSteps,
      failedSteps,
      blockedSteps: 0,
      summary: `Full-Site Production QA Audit completed across ${pillarPlans.length} core pillars (${passedSteps}/${summarySteps.length} passed, ${allFiledBugs.length} bug(s) filed).`,
      metrics: { pillarsRun: pillarPlans.length, passedPillars: passedSteps, failedPillars: failedSteps },
      steps: summarySteps,
    };
    await saveExecutionRecord(summaryExecution);
    return { execution: summaryExecution, filedBugs: allFiledBugs };
  }

  const meta = mapActionToMeta(input);
  const executionId = `run-${randomUUID().slice(0, 8)}`;
  const executionMode: ExecutionMode = input.executionMode ?? "DETERMINISTIC";
  const sandbox = meta.needsSandbox
    ? await resolveOrProvisionSandbox(
        input.sandboxId,
        input.actorEmail,
        input.actorRole,
        input.origin,
      )
    : null;

  const lockKey = sandbox ? `sandbox:${sandbox.id}` : `global:${meta.category}`;
  if (!acquireSandboxLock(lockKey, executionId)) {
    throw new Error(
      `Another test execution is already running on ${sandbox ? sandbox.config.businessName : meta.category}. Wait for completion or cancel the active run to prevent data corruption.`,
    );
  }

  const startedAt = new Date().toISOString();
  const execution: TestExecutionRecord = {
    id: executionId,
    title: scenarioRecord ? scenarioRecord.name : meta.title,
    category: scenarioRecord ? scenarioRecord.category : meta.category,
    suiteKey: meta.suiteKey,
    scenarioId: scenarioRecord?.id ?? input.scenarioId ?? null,
    sandboxId: sandbox?.id ?? null,
    sandboxOrgId: sandbox?.orgId ?? null,
    sandboxName: sandbox?.config.businessName ?? null,
    status: "RUNNING",
    executionMode,
    triggeredBy: input.actorEmail,
    triggerType: input.triggerType ?? (input.retestBugId ? "RETEST" : "MANUAL"),
    environment: process.env.DATABASE_URL ? "PostgreSQL Isolated Sandbox" : "Local Isolated Sandbox",
    configSnapshot: {
      action: input.action,
      operationScenarioId: input.operationScenarioId,
      agentId: input.agentId,
      provider: input.provider,
      workflowTriggerId: input.workflowTriggerId,
      loadProfileId: input.loadProfileId,
      regressionSuites: input.regressionSuites,
      executionMode,
    },
    startedAt,
    completedAt: null,
    durationMs: 0,
    totalSteps: 0,
    passedSteps: 0,
    failedSteps: 0,
    blockedSteps: 0,
    summary: "Running...",
    metrics: {},
    steps: [],
  };

  await saveExecutionRecord(execution);

  const startMs = Date.now();
  const filedBugs: BugReportRecord[] = [];

  try {
    let result: { steps: TestStepResultRecord[]; metrics: Record<string, unknown>; summary: string };

    switch (input.action) {
      case "operations":
        result = await executeLogisticsOperationScenario({
          executionId,
          scenarioId: input.operationScenarioId ?? "scenario_a_delivery",
          sandbox: sandbox!,
          actorEmail: input.actorEmail,
        });
        break;
      case "ai_agent":
        result = await evaluateIndividualAgent({
          executionId,
          agentId: input.agentId ?? "shipment-management",
          sandbox: sandbox!,
          mode: executionMode,
          actorEmail: input.actorEmail,
        });
        break;
      case "ai_multi_agent":
        result = await evaluateMultiAgentRecovery({
          executionId,
          sandbox: sandbox!,
          mode: executionMode,
          actorEmail: input.actorEmail,
        });
        break;
      case "ai_orchestrator":
        result = await evaluateOrchestratorSuite({
          executionId,
          sandbox: sandbox!,
          mode: executionMode,
          actorEmail: input.actorEmail,
        });
        break;
      case "api_integration":
        result = await runApiIntegrationSuite({
          executionId,
          provider: input.provider ?? "carrier-gateway",
        });
        break;
      case "workflow":
        result = await runWorkflowAutomationSuite({
          executionId,
          triggerId: input.workflowTriggerId ?? "new_order_received",
          sandbox: sandbox!,
          actorEmail: input.actorEmail,
        });
        break;
      case "security":
        result = await runSecurityAndIsolationAudit({
          executionId,
          primarySandbox: sandbox!,
          actorEmail: input.actorEmail,
        });
        break;
      case "performance":
        result = await runPerformanceLoadTest({
          executionId,
          profileId: input.loadProfileId ?? "normal",
          sandbox: sandbox!,
          customConcurrency: input.customConcurrency,
          customIterations: input.customIterations,
        });
        break;
      case "database":
        result = await runDatabaseIntegrityAudit({
          executionId,
          sandbox: sandbox!,
        });
        break;
      case "browser_ux":
        result = await runBrowserUxAudit({ executionId });
        break;
      case "regression":
        result = await runRegressionSuites({
          executionId,
          suites: input.regressionSuites ?? [],
          sandbox: sandbox!,
          actorEmail: input.actorEmail,
        });
        break;
      default:
        throw new Error(`Unsupported QA execution action: ${input.action}`);
    }

    const enrichedSteps = result.steps.map(enrichStepDiagnostics);
    const cancelled = isExecutionCancelRequested(executionId);
    const passedSteps = enrichedSteps.filter((s) => s.status === "PASSED").length;
    const failedSteps = enrichedSteps.filter((s) => s.status === "FAILED").length;
    const blockedSteps = enrichedSteps.filter((s) => s.status === "BLOCKED").length;

    execution.steps = enrichedSteps;
    execution.totalSteps = enrichedSteps.length;
    execution.passedSteps = passedSteps;
    execution.failedSteps = failedSteps;
    execution.blockedSteps = blockedSteps;
    execution.metrics = result.metrics;
    execution.summary = cancelled ? `Execution cancelled safely after ${enrichedSteps.length} step(s).` : result.summary;
    execution.status = cancelled
      ? "CANCELLED"
      : failedSteps > 0
        ? "FAILED"
        : blockedSteps > 0
          ? "BLOCKED"
          : "PASSED";
    execution.completedAt = new Date().toISOString();
    execution.durationMs = Math.max(1, Date.now() - startMs);

    await saveExecutionRecord(execution);

    // Refresh sandbox live entity counts after real backend mutations
    if (sandbox) {
      const updatedCounts = await getSandboxLiveCounts(sandbox.orgId);
      await saveBusinessRecord({
        ...sandbox,
        counts: updatedCounts,
        updatedAt: new Date().toISOString(),
      });
    }

    // Update linked Scenario Library record if applicable
    if (scenarioRecord) {
      await saveScenarioRecord({
        ...scenarioRecord,
        lastStatus: execution.status,
        lastExecutionId: execution.id,
        lastExecutedAt: execution.completedAt,
        actualOutcome: execution.summary,
        updatedAt: execution.completedAt,
      });
    }

    // Auto-file Bug Reports for every failed assertion with concrete fix recommendations
    for (const step of execution.steps.filter((s) => s.status === "FAILED")) {
      const severity: BugSeverity = step.severityOnFail ?? "HIGH";
      const advice = diagnoseFailure({
        component: step.component,
        title: step.title,
        errorMessage: step.errorMessage || step.actual,
        expected: step.expected,
        actual: step.actual,
        evidence: step.evidence,
      });
      const bug: BugReportRecord = {
        id: `bug-${randomUUID().slice(0, 8)}`,
        executionId: execution.id,
        stepId: step.id,
        scenarioId: execution.scenarioId,
        sandboxId: execution.sandboxId,
        category: execution.category,
        failedComponent: step.component,
        title: `${step.component}: ${step.title}`,
        errorMessage: step.errorMessage || step.actual,
        logs: step.logs,
        stackTrace: null,
        apiResponse: Object.keys(step.evidence).length > 0 ? step.evidence : null,
        expectedResult: step.expected,
        actualResult: step.actual,
        severity,
        status: "NEW",
        environment: execution.environment,
        suggestedInvestigation: step.recommendation || advice.recommendation,
        remediationSteps: step.fixSteps?.length ? step.fixSteps : advice.fixSteps,
        likelyFiles: step.likelyFiles?.length ? step.likelyFiles : advice.likelyFiles,
        retestSuiteKey: execution.suiteKey,
        retestParams: execution.configSnapshot,
        verifiedRetestExecutionId: null,
        verifiedRetestAt: null,
        notes: "",
        createdAt: execution.completedAt,
        updatedAt: execution.completedAt,
      };
      await saveBugRecord(bug);
      filedBugs.push(bug);
    }

    // If this was a verified retest for a Bug Report and it PASSED, link the verified retest ID
    if (input.retestBugId && execution.status === "PASSED") {
      const currentState = await loadQaState();
      const targetBug = currentState.bugs.find((b) => b.id === input.retestBugId);
      if (targetBug) {
        await saveBugRecord({
          ...targetBug,
          status: "RESOLVED",
          verifiedRetestExecutionId: execution.id,
          verifiedRetestAt: execution.completedAt,
          updatedAt: execution.completedAt,
        });
      }
    }

    await recordQaAdminAudit({
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      action: `QA_RUN_${execution.status}`,
      targetType: execution.category,
      targetId: execution.id,
      detail: `${execution.title} finished ${execution.status} (${passedSteps}/${execution.totalSteps} assertions passed in ${execution.durationMs}ms).`,
      origin: input.origin,
    });

    return { execution, filedBugs };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    execution.status = "FAILED";
    execution.summary = errMsg;
    execution.completedAt = new Date().toISOString();
    execution.durationMs = Math.max(1, Date.now() - startMs);
    execution.failedSteps = Math.max(1, execution.failedSteps);
    await saveExecutionRecord(execution);

    const advice = diagnoseFailure({
      component: execution.title,
      title: `Execution Error: ${execution.title}`,
      errorMessage: errMsg,
      expected: "Test suite completes without uncaught exception",
      actual: errMsg,
    });
    const bug: BugReportRecord = {
      id: `bug-${randomUUID().slice(0, 8)}`,
      executionId: execution.id,
      stepId: null,
      scenarioId: execution.scenarioId,
      sandboxId: execution.sandboxId,
      category: execution.category,
      failedComponent: execution.title,
      title: `Execution Error: ${execution.title}`,
      errorMessage: errMsg,
      logs: [errMsg],
      stackTrace: err instanceof Error ? (err.stack ?? null) : null,
      apiResponse: null,
      expectedResult: "Test suite completes without uncaught exception",
      actualResult: errMsg,
      severity: "HIGH",
      status: "NEW",
      environment: execution.environment,
      suggestedInvestigation: advice.recommendation,
      remediationSteps: advice.fixSteps,
      likelyFiles: advice.likelyFiles,
      retestSuiteKey: execution.suiteKey,
      retestParams: execution.configSnapshot,
      verifiedRetestExecutionId: null,
      verifiedRetestAt: null,
      notes: "",
      createdAt: execution.completedAt,
      updatedAt: execution.completedAt,
    };
    await saveBugRecord(bug);
    filedBugs.push(bug);
    return { execution, filedBugs };
  } finally {
    releaseSandboxLock(lockKey, executionId);
    clearExecutionCancel(executionId);
  }
}

export async function cancelQaExecution(input: {
  executionId: string;
  actorEmail: string;
  actorRole: string;
  origin?: string | null;
}): Promise<TestExecutionRecord | null> {
  requestExecutionCancel(input.executionId);
  const state = await loadQaState();
  const exe = state.executions.find((e) => e.id === input.executionId);
  if (!exe) return null;
  if (exe.status === "RUNNING" || exe.status === "PENDING") {
    const updated: TestExecutionRecord = {
      ...exe,
      status: "CANCELLED",
      cancelRequested: true,
      completedAt: new Date().toISOString(),
      summary: "Cancelled by platform administrator.",
    };
    await saveExecutionRecord(updated);
    await recordQaAdminAudit({
      actorEmail: input.actorEmail,
      actorRole: input.actorRole,
      action: "QA_RUN_CANCELLED",
      targetType: "TEST_EXECUTION",
      targetId: updated.id,
      detail: `Safely cancelled execution ${updated.id} (${updated.title}).`,
      origin: input.origin,
    });
    return updated;
  }
  return exe;
}
