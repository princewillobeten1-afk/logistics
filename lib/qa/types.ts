import type { BusinessArchetype, BusinessTier, TransportMode } from "@/lib/business-config/types";
import type { CoreAgentId } from "@/lib/agents/catalog";

export type QaSectionId =
  | "overview"
  | "business"
  | "operations"
  | "ai-agents"
  | "orchestrator"
  | "integrations"
  | "workflows"
  | "security"
  | "performance"
  | "database"
  | "browser-ux"
  | "regression"
  | "scenarios"
  | "history"
  | "bugs"
  | "readiness";

export type BusinessCategory =
  | "COURIER_PARCEL"
  | "THIRD_PARTY_3PL"
  | "FREIGHT_FORWARDING"
  | "ROAD_TRANSPORT"
  | "AIR_FREIGHT"
  | "OCEAN_FREIGHT"
  | "WAREHOUSING_DISTRIBUTION"
  | "SUPPLY_CHAIN_MANAGEMENT"
  | "LAST_MILE_DELIVERY"
  | "ECOMMERCE_FULFILLMENT"
  | "COLD_CHAIN_LOGISTICS"
  | "MULTIMODAL_TRANSPORT";

export type BusinessTemplateId =
  | "small_courier"
  | "medium_logistics"
  | "large_enterprise"
  | "intl_freight"
  | "third_party_3pl"
  | "ecommerce_fulfillment"
  | "warehouse_distribution"
  | "multimodal_transport"
  | "custom";

export type SandboxStatus = "ACTIVE" | "PAUSED" | "RESETTING";

export interface SimulatedBusinessConfig {
  businessName: string;
  businessCategory: BusinessCategory;
  businessSize: BusinessTier;
  templateId: BusinessTemplateId;
  archetype: BusinessArchetype;
  employeeCount: number;
  departmentCount: number;
  branchCount: number;
  warehouseCount: number;
  vehicleCount: number;
  driverCount: number;
  carrierCount: number;
  customerCount: number;
  supplierCount: number;
  initialOrderCount: number;
  initialShipmentCount: number;
  monthlyShipmentVolume: number;
  operatingLocations: string[];
  internationalCoverage: boolean;
  operatingHours: string;
  transportModes: TransportMode[];
}

export interface SandboxEntityCounts {
  users: number;
  warehouses: number;
  carriers: number;
  vehicles: number;
  drivers: number;
  customers: number;
  orders: number;
  shipments: number;
  exceptions: number;
  approvals: number;
  connectors: number;
  voiceCalls: number;
}

export interface SimulatedBusinessRecord {
  id: string;
  orgId: string;
  orgSlug: string;
  status: SandboxStatus;
  config: SimulatedBusinessConfig;
  classifiedTier: BusinessTier;
  complexityScore: number;
  counts: SandboxEntityCounts;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastResetAt: string | null;
}

export type TestExecutionStatus =
  | "PENDING"
  | "RUNNING"
  | "PASSED"
  | "FAILED"
  | "BLOCKED"
  | "CANCELLED"
  | "NOT_TESTED";

export type TestCategory =
  | "BUSINESS_SIMULATION"
  | "LOGISTICS_OPERATIONS"
  | "AI_AGENT"
  | "AI_ORCHESTRATOR"
  | "API_INTEGRATION"
  | "WORKFLOW"
  | "SECURITY"
  | "PERFORMANCE"
  | "DATABASE_INTEGRITY"
  | "BROWSER_UX"
  | "REGRESSION"
  | "CUSTOM_SCENARIO";

export type ExecutionMode = "DETERMINISTIC" | "LIVE_LLM";

export interface TestStepResultRecord {
  id: string;
  executionId: string;
  stepOrder: number;
  component: string;
  title: string;
  status: "PASSED" | "FAILED" | "BLOCKED" | "SKIPPED";
  durationMs: number;
  expected: string;
  actual: string;
  severityOnFail?: BugSeverity;
  blockingGate?: boolean;
  evidence: Record<string, unknown>;
  logs: string[];
  errorMessage?: string | null;
  recommendation?: string | null;
  fixSteps?: string[];
  likelyFiles?: string[];
}

export interface TestExecutionRecord {
  id: string;
  title: string;
  category: TestCategory;
  suiteKey: string;
  scenarioId: string | null;
  sandboxId: string | null;
  sandboxOrgId: string | null;
  sandboxName: string | null;
  status: TestExecutionStatus;
  executionMode: ExecutionMode;
  triggeredBy: string;
  triggerType: "MANUAL" | "REGRESSION" | "RETEST" | "SCHEDULED";
  environment: string;
  configSnapshot: Record<string, unknown>;
  startedAt: string;
  completedAt: string | null;
  durationMs: number;
  totalSteps: number;
  passedSteps: number;
  failedSteps: number;
  blockedSteps: number;
  summary: string;
  metrics: Record<string, unknown>;
  steps: TestStepResultRecord[];
  cancelRequested?: boolean;
}

export interface TestScenarioRecord {
  id: string;
  name: string;
  description: string;
  category: TestCategory;
  suiteGroup: string;
  businessType: BusinessCategory | "ANY";
  initialConditions: string;
  requiredTestData: string[];
  executionSteps: string[];
  expectedOutcome: string;
  assertions: string[];
  actionKey: string;
  actionParams: Record<string, unknown>;
  scheduleCron: string | null;
  lastStatus: TestExecutionStatus;
  lastExecutionId: string | null;
  lastExecutedAt: string | null;
  actualOutcome: string | null;
  isBuiltIn: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type BugSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export type BugStatus =
  | "NEW"
  | "INVESTIGATING"
  | "IN_PROGRESS"
  | "FIXED"
  | "RETESTING"
  | "RESOLVED";

export interface BugReportRecord {
  id: string;
  executionId: string;
  stepId: string | null;
  scenarioId: string | null;
  sandboxId: string | null;
  category: TestCategory;
  failedComponent: string;
  title: string;
  errorMessage: string;
  logs: string[];
  stackTrace: string | null;
  apiResponse: Record<string, unknown> | null;
  expectedResult: string;
  actualResult: string;
  severity: BugSeverity;
  status: BugStatus;
  environment: string;
  suggestedInvestigation: string;
  remediationSteps?: string[];
  likelyFiles?: string[];
  retestSuiteKey: string;
  retestParams: Record<string, unknown>;
  verifiedRetestExecutionId: string | null;
  verifiedRetestAt: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type IntegrationClassification =
  | "REAL_PRODUCTION"
  | "OFFICIAL_SANDBOX"
  | "MOCK_SIMULATED"
  | "UNIMPLEMENTED"
  | "FAILED";

export type MockFaultMode =
  | "SUCCESS"
  | "AUTH_FAILURE"
  | "INVALID_REQUEST"
  | "TIMEOUT"
  | "SERVER_ERROR"
  | "RATE_LIMIT"
  | "DELAYED"
  | "DUPLICATE"
  | "MISSING_DATA"
  | "DOWNTIME"
  | "RECOVERY";

export interface MockTraceEntry {
  id: string;
  timestamp: string;
  method: string;
  faultMode: MockFaultMode;
  httpStatus: number;
  latencyMs: number;
  idempotencyKey: string | null;
  requestPreview: string;
  responsePreview: string;
  ok: boolean;
}

export interface MockEndpointRecord {
  id: string;
  provider: string;
  name: string;
  category:
    | "CARRIER"
    | "TRACKING"
    | "MAPPING"
    | "GEOLOCATION"
    | "ROUTE_OPTIMIZATION"
    | "WMS"
    | "ERP"
    | "CRM"
    | "PAYMENT"
    | "ACCOUNTING"
    | "EMAIL"
    | "SMS"
    | "NOTIFICATION"
    | "CUSTOMS_FREIGHT";
  endpointPath: string;
  authMethod: string;
  requestFormat: string;
  responseFormat: string;
  classification: IntegrationClassification;
  hasOfficialSandbox: boolean;
  sandboxEnvVar: string | null;
  activeFaultMode: MockFaultMode;
  simulatedLatencyMs: number;
  isProviderDown: boolean;
  downtimeRequestsRemaining: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  totalCalls: number;
  failedCalls: number;
  seenIdempotencyKeys: string[];
  recentTraces: MockTraceEntry[];
}

export interface AdminAuditLogRecord {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  detail: string;
  origin: string | null;
  createdAt: string;
}

export type ReadinessVerdict =
  | "NOT_READY"
  | "READY_WITH_OUTSTANDING_LIMITATIONS"
  | "READY_FOR_CONTROLLED_PILOT"
  | "READY_FOR_PRODUCTION_DEPLOYMENT";

export type ReadinessCoverageStatus = "TESTED" | "PARTIAL" | "UNTESTED";

export interface ReadinessDimension {
  key: string;
  label: string;
  coverage: ReadinessCoverageStatus;
  status: "PASS" | "WARN" | "FAIL" | "UNTESTED";
  blocking: boolean;
  passedRuns: number;
  failedRuns: number;
  detail: string;
}

export interface ProductionReadinessReport {
  verdict: ReadinessVerdict;
  verdictLabel: string;
  evaluatedAt: string;
  explanation: string;
  blockingFailures: Array<{
    dimension: string;
    reason: string;
    recommendation?: string;
    bugId?: string;
    executionId?: string;
  }>;
  testedCount: number;
  partialCount: number;
  untestedCount: number;
  dimensions: ReadinessDimension[];
}

export interface DiscoveredAgentTelemetry {
  id: CoreAgentId;
  number: number;
  name: string;
  domainName: string;
  department: string;
  primaryRole: string;
  capabilities: string[];
  assignedTools: string[];
  permissions: string[];
  dependencies: string[];
  targetRoute: string;
  status: "ACTIVE" | "DEGRADED" | "UNTESTED";
  testsExecuted: number;
  successfulExecutions: number;
  failedExecutions: number;
  avgExecutionMs: number;
  toolCallFailures: number;
  escalationCount: number;
  lastEvaluatedAt: string | null;
  recentExecutionIds: string[];
}

export interface QaDashboardSummary {
  totalExecuted: number;
  passed: number;
  failed: number;
  blocked: number;
  running: number;
  notYetExecuted: number;
  criticalIssues: number;
  highPriorityIssues: number;
  securityVulnerabilities: number;
  aiAgentPassRate: number | null;
  integrationReliabilityRate: number | null;
  workflowSuccessRate: number | null;
  avgApiLatencyMs: number | null;
  latestExecutionAt: string | null;
  latestExecutionTitle: string | null;
  activeSandboxes: number;
  readinessVerdict: ReadinessVerdict;
  readinessVerdictLabel: string;
}

export type LogisticsOperationScenarioId =
  | "scenario_a_delivery"
  | "scenario_b_breakdown"
  | "scenario_c_shortage"
  | "scenario_d_delay"
  | "scenario_e_carrier_failure"
  | "scenario_f_international_freight"
  | "scenario_g_concurrent_ops";

export type WorkflowTriggerId =
  | "new_order_received"
  | "shipment_delayed"
  | "vehicle_breakdown"
  | "warehouse_capacity_exceeded"
  | "inventory_shortage"
  | "driver_unavailable"
  | "carrier_unavailable"
  | "customer_complaint_received"
  | "delivery_completed"
  | "payment_overdue"
  | "simultaneous_multi_event";

export type LoadTestProfileId =
  | "normal"
  | "high"
  | "stress"
  | "spike"
  | "endurance";

export type RegressionSuiteId =
  | "authentication"
  | "workspace_management"
  | "tenant_isolation"
  | "orders"
  | "shipments"
  | "fleet"
  | "warehouses"
  | "planning"
  | "exceptions"
  | "approvals"
  | "customers"
  | "ai_agents"
  | "ai_orchestrator"
  | "business_configuration"
  | "api_integrations"
  | "customer_support_channels"
  | "voice_agent"
  | "returns_documents"
  | "tactics_intelligence"
  | "full_site_routes_apis";
