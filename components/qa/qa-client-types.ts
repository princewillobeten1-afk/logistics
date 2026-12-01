import type {
  AdminAuditLogRecord,
  BugReportRecord,
  DiscoveredAgentTelemetry,
  ExecutionMode,
  LoadTestProfileId,
  LogisticsOperationScenarioId,
  MockEndpointRecord,
  ProductionReadinessReport,
  QaDashboardSummary,
  QaSectionId,
  RegressionSuiteId,
  SimulatedBusinessRecord,
  TestExecutionRecord,
  TestScenarioRecord,
  WorkflowTriggerId,
} from "@/lib/qa/types";
import type { BusinessTemplateSpec } from "@/lib/qa/business-engine";
import type { BusinessCategory } from "@/lib/qa/types";
import type { BusinessArchetype } from "@/lib/business-config/types";
import type { CoreAgentId } from "@/lib/agents/catalog";

export interface QaCatalogs {
  businessTemplates: BusinessTemplateSpec[];
  businessCategories: Array<{
    id: BusinessCategory;
    label: string;
    archetype: BusinessArchetype;
  }>;
  operationScenarios: Array<{
    id: LogisticsOperationScenarioId;
    code: string;
    title: string;
    summary: string;
    stages?: string[];
  }>;
  workflowTriggers: Array<{
    id: WorkflowTriggerId;
    label: string;
    description: string;
  }>;
  loadProfiles: Array<{
    id: LoadTestProfileId;
    label: string;
    concurrency: number;
    iterations: number;
    description: string;
  }>;
  regressionSuites: Array<{
    id: RegressionSuiteId;
    label: string;
  }>;
}

export interface QaOverviewPayload {
  admin: {
    email: string;
    role: string;
    allowlistConfigured: boolean;
    accessNote: string;
  };
  summary: QaDashboardSummary;
  readiness: ProductionReadinessReport;
  agents: DiscoveredAgentTelemetry[];
  businesses: SimulatedBusinessRecord[];
  scenarios: TestScenarioRecord[];
  executions: TestExecutionRecord[];
  bugs: BugReportRecord[];
  mocks: MockEndpointRecord[];
  auditLogs: AdminAuditLogRecord[];
  catalogs: QaCatalogs;
}

export interface QaRunRequest {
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
}

export interface QaPanelSharedProps {
  data: QaOverviewPayload;
  activeSandboxId: string | null;
  busyAction: string | null;
  onSelectSection: (section: QaSectionId) => void;
  onSelectSandbox: (sandboxId: string | null) => void;
  onRunTest: (payload: QaRunRequest, label: string) => Promise<TestExecutionRecord | null>;
  onRefresh: () => Promise<void>;
  onNotify: (kind: "ok" | "error" | "info", message: string) => void;
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function formatPct(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  return `${val}%`;
}

export function formatMs(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

export function toneClassForStatus(
  status: string,
): "qa-tone-ok" | "qa-tone-warn" | "qa-tone-crit" | "qa-tone-neutral" {
  switch (status) {
    case "PASSED":
    case "PASS":
    case "ACTIVE":
    case "RESOLVED":
    case "REAL_PRODUCTION":
    case "OFFICIAL_SANDBOX":
    case "READY_FOR_PRODUCTION_DEPLOYMENT":
      return "qa-tone-ok";
    case "FAILED":
    case "FAIL":
    case "CRITICAL":
    case "NOT_READY":
    case "BLOCKED":
      return "qa-tone-crit";
    case "WARN":
    case "HIGH":
    case "PAUSED":
    case "DEGRADED":
    case "RUNNING":
    case "RETESTING":
    case "INVESTIGATING":
    case "IN_PROGRESS":
    case "MOCK_SIMULATED":
    case "READY_WITH_OUTSTANDING_LIMITATIONS":
    case "READY_FOR_CONTROLLED_PILOT":
      return "qa-tone-warn";
    default:
      return "qa-tone-neutral";
  }
}
