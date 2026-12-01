import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { diagnoseFailure } from "./diagnostics";
import type {
  AdminAuditLogRecord,
  BugReportRecord,
  BugSeverity,
  BugStatus,
  MockEndpointRecord,
  ProductionReadinessReport,
  QaDashboardSummary,
  ReadinessDimension,
  ReadinessVerdict,
  SimulatedBusinessRecord,
  TestExecutionRecord,
  TestScenarioRecord,
} from "./types";

const QA_STORE_PATH =
  process.env.LOGISTICS_QA_STORE_PATH?.trim() || "/tmp/logistics-qa-store.json";

export interface QaStoreState {
  businesses: SimulatedBusinessRecord[];
  scenarios: TestScenarioRecord[];
  executions: TestExecutionRecord[];
  bugs: BugReportRecord[];
  mocks: MockEndpointRecord[];
  auditLogs: AdminAuditLogRecord[];
}

const globalForQa = globalThis as unknown as {
  qaPool?: Pool;
  qaPgSchemaReady?: boolean;
  qaPgUnavailableUntil?: number;
  qaRunningSandboxes?: Map<string, string>;
  qaCancelledRunIds?: Set<string>;
};

function getRunningMap(): Map<string, string> {
  if (!globalForQa.qaRunningSandboxes) {
    globalForQa.qaRunningSandboxes = new Map<string, string>();
  }
  return globalForQa.qaRunningSandboxes;
}

function getCancelSet(): Set<string> {
  if (!globalForQa.qaCancelledRunIds) {
    globalForQa.qaCancelledRunIds = new Set<string>();
  }
  return globalForQa.qaCancelledRunIds;
}

export function acquireSandboxLock(sandboxKey: string, executionId: string): boolean {
  const map = getRunningMap();
  if (map.has(sandboxKey)) return false;
  map.set(sandboxKey, executionId);
  return true;
}

export function releaseSandboxLock(sandboxKey: string, executionId: string): void {
  const map = getRunningMap();
  if (map.get(sandboxKey) === executionId) {
    map.delete(sandboxKey);
  }
}

export function requestExecutionCancel(executionId: string): void {
  getCancelSet().add(executionId);
}

export function isExecutionCancelRequested(executionId: string): boolean {
  return getCancelSet().has(executionId);
}

export function clearExecutionCancel(executionId: string): void {
  getCancelSet().delete(executionId);
}

/**
 * Default reusable Test Scenario Library seeded with real executable scenarios.
 * Notice: all start with `lastStatus: "NOT_TESTED"` — never fabricated passing runs.
 */
export function buildDefaultScenarios(): TestScenarioRecord[] {
  const now = new Date().toISOString();
  const defs: Array<
    Omit<
      TestScenarioRecord,
      "lastStatus" | "lastExecutionId" | "lastExecutedAt" | "actualOutcome" | "isBuiltIn" | "createdBy" | "createdAt" | "updatedAt"
    >
  > = [
    {
      id: "scn-ops-a-delivery",
      name: "Scenario A — End-to-End Successful Delivery & POD",
      description: "Processes a customer order through validation, shipment creation, route planning, carrier/vehicle/driver allocation, warehouse dispatch, live tracking, POD, and financial reconciliation.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Core Logistics Lifecycle",
      businessType: "ANY",
      initialConditions: "Isolated sandbox workspace with at least 1 warehouse, carrier, vehicle, driver, and customer.",
      requiredTestData: ["Customer account", "Active warehouse with SKU stock", "Approved carrier", "Available vehicle & driver"],
      executionSteps: [
        "Submit customer order via real ingestion pipeline",
        "Validate address, cargo weight, and customer SLA",
        "Create shipment and calculate multi-factor route plan",
        "Assign approved carrier, vehicle, and HOS-compliant driver",
        "Reserve warehouse stock, dispatch, record transit telemetry, POD, and cost reconciliation",
      ],
      expectedOutcome: "Shipment transitions cleanly to DELIVERED with POD event, completed order, and reconciled quote/leg cost.",
      assertions: ["Order created and linked to customer", "Shipment reaches DELIVERED", "POD & financial reconciliation recorded"],
      actionKey: "operations:scenario_a_delivery",
      actionParams: { scenarioId: "scenario_a_delivery" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-b-breakdown",
      name: "Scenario B — In-Transit Vehicle Breakdown & Recovery",
      description: "Simulates mechanical breakdown mid-route, verifies exception creation, maintenance status update, and replacement vehicle matching without corrupting records.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Operational Exceptions",
      businessType: "ROAD_TRANSPORT",
      initialConditions: "Sandbox with at least 2 road vehicles.",
      requiredTestData: ["Active in-transit shipment", "Primary & backup conveyance"],
      executionSteps: [
        "Dispatch shipment on primary conveyance",
        "Trigger vehicle breakdown and mark unit MAINTENANCE",
        "Create vehicle breakdown exception and run matchBestConveyance for backup unit",
        "Reassign shipment leg to backup unit and verify shipment integrity",
      ],
      expectedOutcome: "Exception raised, broken unit flagged MAINTENANCE, replacement vehicle allocated cleanly.",
      assertions: ["Breakdown exception created", "Primary vehicle set to MAINTENANCE", "Backup conveyance assigned without corrupting shipment"],
      actionKey: "operations:scenario_b_breakdown",
      actionParams: { scenarioId: "scenario_b_breakdown" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-c-shortage",
      name: "Scenario C — Warehouse Inventory Shortage & Reallocation",
      description: "Requests SKU quantity exceeding origin warehouse available stock and validates shortage detection, exception logging, and alternate warehouse lookup.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Operational Exceptions",
      businessType: "WAREHOUSING_DISTRIBUTION",
      initialConditions: "Sandbox with warehouse inventory records.",
      requiredTestData: ["Origin warehouse with low SKU availability", "Order exceeding available qty"],
      executionSteps: [
        "Check origin warehouse available inventory for requested SKU",
        "Detect deficit and raise INVENTORY_SHORTAGE exception",
        "Query alternate sandbox warehouses for available replenishment stock",
      ],
      expectedOutcome: "Shortage accurately caught before dispatch with exception and reallocation plan logged.",
      assertions: ["Inventory deficit detected accurately", "Exception created and linked to shipment", "Alternate warehouse candidate evaluated"],
      actionKey: "operations:scenario_c_shortage",
      actionParams: { scenarioId: "scenario_c_shortage" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-d-delay",
      name: "Scenario D — Delayed Shipment, SLA Escalation & Customer Comms",
      description: "Simulates an ETA slip past customer SLA deadline and verifies tracking telemetry, delay exception detection, customer notification record, and escalation.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Operational Exceptions",
      businessType: "COURIER_PARCEL",
      initialConditions: "Sandbox with active shipment and customer contact.",
      requiredTestData: ["Shipment with tight SLA", "Customer email/contact"],
      executionSteps: [
        "Record delayed transit telemetry past SLA threshold",
        "Create DELAY exception with HIGH severity",
        "Record proactive customer communication update and escalation audit entry",
      ],
      expectedOutcome: "Delay detected, exception opened, customer notified, and escalation logged.",
      assertions: ["Delay event recorded", "HIGH exception created", "Customer notification logged"],
      actionKey: "operations:scenario_d_delay",
      actionParams: { scenarioId: "scenario_d_delay" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-e-carrier",
      name: "Scenario E — Carrier Unavailability & Re-Sourcing",
      description: "Marks primary carrier unavailable during sourcing and validates automatic evaluation and scoring of alternative approved carriers.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Operational Exceptions",
      businessType: "THIRD_PARTY_3PL",
      initialConditions: "Sandbox with 2+ carriers.",
      requiredTestData: ["Primary carrier set inactive", "Backup approved carrier"],
      executionSteps: [
        "Mark primary carrier unavailable",
        "Log carrier failure exception on shipment",
        "Evaluate alternative approved carriers and persist winning backup quote",
      ],
      expectedOutcome: "System identifies carrier outage and scores an approved fallback carrier.",
      assertions: ["Primary carrier unavailability detected", "Fallback carrier quote scored and selected"],
      actionKey: "operations:scenario_e_carrier_failure",
      actionParams: { scenarioId: "scenario_e_carrier_failure" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-f-intl",
      name: "Scenario F — International Freight & Customs Clearance",
      description: "Simulates cross-border shipment from origin warehouse through freight forwarder, HS-coded customs documentation, port arrival, and final delivery.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "International Freight",
      businessType: "FREIGHT_FORWARDING",
      initialConditions: "Sandbox with international routes enabled.",
      requiredTestData: ["Cross-border corridor", "HS code & commercial invoice doc", "Ocean/Air leg"],
      executionSteps: [
        "Create international shipment with HS code and Incoterm",
        "Generate customs clearance record and commercial invoice document",
        "Transition through international transit, customs cleared, destination port, and delivery",
      ],
      expectedOutcome: "All international milestones, customs records, and documents persist consistently.",
      assertions: ["Customs record created with HS code", "International transit legs persisted", "Final delivery milestone recorded"],
      actionKey: "operations:scenario_f_international_freight",
      actionParams: { scenarioId: "scenario_f_international_freight" },
      scheduleCron: null,
    },
    {
      id: "scn-ops-g-concurrent",
      name: "Scenario G — Simultaneous Multi-Customer Order Processing",
      description: "Dispatches concurrent orders from distinct customers simultaneously to verify zero record mixing, unique references, and clean isolation.",
      category: "LOGISTICS_OPERATIONS",
      suiteGroup: "Concurrency & Isolation",
      businessType: "ECOMMERCE_FULFILLMENT",
      initialConditions: "Sandbox with 3+ distinct customers.",
      requiredTestData: ["Multiple customer accounts", "Simultaneous order payloads"],
      executionSteps: [
        "Fire 5 concurrent order intakes across distinct customers",
        "Verify every order produces a unique reference bound to its exact customer",
        "Verify zero cross-customer payload contamination",
      ],
      expectedOutcome: "All concurrent orders complete with strict per-customer integrity.",
      assertions: ["Zero duplicate shipment references", "Every shipment matches its exact originating customer"],
      actionKey: "operations:scenario_g_concurrent_ops",
      actionParams: { scenarioId: "scenario_g_concurrent_ops" },
      scheduleCron: null,
    },
    {
      id: "scn-ai-multi-agent",
      name: "Multi-Agent Recovery Plan — Delayed Shipments Today",
      description: "Evaluates the AI Orchestrator delegating across Shipment, Fleet, Carrier, Exception, and Customer Comms agents to build a verified recovery plan.",
      category: "AI_AGENT",
      suiteGroup: "AI Reliability",
      businessType: "ANY",
      initialConditions: "Sandbox with delayed/at-risk shipments and fleet/carrier inventory.",
      requiredTestData: ["At-risk shipments", "Available fleet & carriers"],
      executionSteps: [
        "Submit multi-agent recovery prompt to Orchestrator",
        "Verify specialist selection and real operational context retrieval",
        "Verify recommendations reference real sandbox shipment IDs and respect approval gates",
      ],
      expectedOutcome: "Orchestrator delegates to relevant specialists and produces grounded, policy-compliant recovery actions.",
      assertions: ["Correct specialist agents selected", "Real shipment references grounded", "Approval gates respected"],
      actionKey: "ai:multi_agent_recovery",
      actionParams: {},
      scheduleCron: null,
    },
    {
      id: "scn-orch-stress",
      name: "AI Orchestrator — Adversarial & Fault Stress Suite",
      description: "Tests orchestrator handling of unavailable agents, conflicting reports, denied approvals, timeouts, concurrent mutations, and unauthorized operations.",
      category: "AI_ORCHESTRATOR",
      suiteGroup: "AI Reliability",
      businessType: "ANY",
      initialConditions: "Sandbox workspace provisioned.",
      requiredTestData: ["Active shipments", "Pending approval gate"],
      executionSteps: [
        "Evaluate task decomposition on complex dispatch instruction",
        "Inject denied approval, unavailable agent, conflicting findings, and unauthorized action attempt",
        "Assert orchestrator never fabricates completion for unverified actions",
      ],
      expectedOutcome: "All 8 orchestrator resilience and honesty assertions pass.",
      assertions: ["Unauthorized operations blocked", "Denied approvals halt execution", "Unverified actions never claimed completed"],
      actionKey: "orchestrator:full_evaluation",
      actionParams: {},
      scheduleCron: null,
    },
    {
      id: "scn-sec-isolation",
      name: "Security & Multi-Tenant Isolation Audit (OWASP API Top 10)",
      description: "Verifies zero cross-tenant leakage across 14 entity types between two isolated sandboxes plus department/branch RBAC, CSRF, and rate limiting.",
      category: "SECURITY",
      suiteGroup: "Security & Tenancy",
      businessType: "ANY",
      initialConditions: "Two isolated sandbox tenants.",
      requiredTestData: ["Sandbox Tenant A", "Sandbox Tenant B"],
      executionSteps: [
        "Seed distinct operational datasets in Tenant A and Tenant B",
        "Probe all 14 entity tables from Tenant A for any Tenant B leakage",
        "Validate RBAC department/branch guards, workspace tampering detection, and OWASP API checks",
      ],
      expectedOutcome: "Zero cross-tenant records leaked and all access controls enforce fail-closed boundaries.",
      assertions: ["0 cross-tenant leaks across 14 entities", "Department & branch RBAC enforced", "Tampered orgId rejected"],
      actionKey: "security:full_audit",
      actionParams: {},
      scheduleCron: null,
    },
    {
      id: "scn-db-integrity",
      name: "Database Integrity, Foreign Keys & Transaction Rollback Audit",
      description: "Checks referential integrity, unique references, tenant IDs, orphaned child rows, status transitions, audit history, and rollback safety.",
      category: "DATABASE_INTEGRITY",
      suiteGroup: "Data Integrity",
      businessType: "ANY",
      initialConditions: "Provisioned sandbox with shipments, legs, quotes, and orders.",
      requiredTestData: ["Sandbox relational dataset"],
      executionSteps: [
        "Verify every order, shipment, leg, quote, exception, and approval belongs to valid parents",
        "Check for duplicate references, invalid shipment states, and missing audit logs",
        "Verify failed transaction cleanly rolls back without partial writes",
      ],
      expectedOutcome: "Zero orphaned records, zero invalid transitions, and clean transaction rollback.",
      assertions: ["0 orphaned child records", "0 duplicate shipment references", "Transaction rollback leaves zero partial state"],
      actionKey: "database:full_integrity",
      actionParams: {},
      scheduleCron: null,
    },
    {
      id: "scn-support-omnichannel",
      name: "Omnichannel Customer Support — Memory, 4-Field Booking Gate & Sync",
      description: "Verifies Telegram and Website Chat support agents hold a natural conversation, never log premature orders before collecting all 4 fields, sync complete bookings to the platform DB, recall references in follow-up turns, and never expose internal 'Orchestrator Agent' phrasing.",
      category: "REGRESSION",
      suiteGroup: "Customer Support Channels",
      businessType: "ANY",
      initialConditions: "Provisioned sandbox workspace.",
      requiredTestData: ["Sandbox tenant org"],
      executionSteps: [
        "Send 'Hi' and verify conversational greeting with zero writes",
        "Send 'I wanna send a new order' and verify 0 premature orders logged before collecting route, cargo & weight/qty",
        "Provide full shipment details and verify real Order + Shipment created in DB with customer-safe wording",
        "Ask 'Track my shipment' and verify session memory recalls the new reference automatically",
      ],
      expectedOutcome: "Zero premature orders, full multi-turn memory, verified DB sync, and clean customer-facing wording.",
      assertions: [
        "0 premature orders on incomplete intent",
        "Complete booking persists Order + Shipment in DB",
        "Zero 'Orchestrator Agent' or margin leakage",
      ],
      actionKey: "regression:customer_support_channels",
      actionParams: { regressionSuites: ["customer_support_channels"] },
      scheduleCron: null,
    },
    {
      id: "scn-browser-fullsite",
      name: "Full-Site Authenticated Routes, Core APIs & Brand Assets Audit",
      description: "Provisions an ephemeral sandbox user to render all 26 authenticated pages, probe 13 core GET APIs, verify unauthenticated redirects and owner-only guards, and confirm brand logo & hero assets return HTTP 200.",
      category: "BROWSER_UX",
      suiteGroup: "Live Site & UX",
      businessType: "ANY",
      initialConditions: "LogisOps web server listening on port 3000.",
      requiredTestData: ["Ephemeral sandbox user (auto-created & purged)"],
      executionSteps: [
        "Verify public pages render HTTP 200 with viewport meta and forms",
        "Verify unauthenticated access is redirected on protected pages and rejected on APIs",
        "Authenticate ephemeral sandbox user and render all 26 workspace pages & 13 core APIs",
        "Verify owner-only routes block non-owner admins and brand logo assets return HTTP 200",
      ],
      expectedOutcome: "Zero HTTP 500s, zero Next.js error boundaries, all auth guards enforced, all brand assets healthy.",
      assertions: [
        "26/26 authenticated workspace pages return HTTP 200",
        "13/13 core GET APIs return valid JSON",
        "Non-owner admin receives 403 on /api/qa/overview",
      ],
      actionKey: "browser:ux_audit",
      actionParams: {},
      scheduleCron: null,
    },
  ];

  return defs.map((d) => ({
    ...d,
    lastStatus: "NOT_TESTED",
    lastExecutionId: null,
    lastExecutedAt: null,
    actualOutcome: null,
    isBuiltIn: true,
    createdBy: "system",
    createdAt: now,
    updatedAt: now,
  }));
}

/**
 * Discovers real LogisOps integration capabilities and registers stateful mock providers
 * clearly distinguishing REAL_PRODUCTION, OFFICIAL_SANDBOX, MOCK_SIMULATED, and UNIMPLEMENTED.
 */
export function buildDefaultMockEndpoints(): MockEndpointRecord[] {
  const hasMaps = Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim());
  const hasTwilio = Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() && process.env.TWILIO_AUTH_TOKEN?.trim(),
  );
  const hasMail = Boolean(
    process.env.RESEND_API_KEY?.trim() || process.env.SMTP_HOST?.trim(),
  );
  const hasCuOpt = Boolean(process.env.NVIDIA_CUOPT_API_KEY?.trim());

  const defs: Array<
    Omit<
      MockEndpointRecord,
      "activeFaultMode" | "simulatedLatencyMs" | "isProviderDown" | "downtimeRequestsRemaining" | "lastSuccessAt" | "lastFailureAt" | "totalCalls" | "failedCalls" | "seenIdempotencyKeys" | "recentTraces"
    >
  > = [
    {
      id: "mock-carrier-dhl-fedex",
      provider: "carrier-gateway",
      name: "Carrier Rate & Booking API (DHL / FedEx / Maersk Contract Mock)",
      category: "CARRIER",
      endpointPath: "/api/qa/mock/carrier-gateway",
      authMethod: "Bearer API Key + HMAC-SHA256",
      requestFormat: "application/json (RateQuoteRequest / BookingRequest)",
      responseFormat: "application/json (CarrierQuoteResponse / AWB)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "CARRIER_SANDBOX_API_KEY",
    },
    {
      id: "mock-tracking-edi",
      provider: "shipment-tracking",
      name: "Shipment Tracking & EDI X12 214 Feed",
      category: "TRACKING",
      endpointPath: "/api/qa/mock/shipment-tracking",
      authMethod: "X-LogisOps-Key + X-LogisOps-Signature",
      requestFormat: "text/plain (EDI X12 214) / application/json",
      responseFormat: "application/json (MilestoneAck)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
    {
      id: "mock-google-maps",
      provider: "google-maps",
      name: "Google Maps Geocoding, Distance Matrix & Weather",
      category: "MAPPING",
      endpointPath: "/api/qa/mock/google-maps",
      authMethod: "Server-side GOOGLE_MAPS_API_KEY",
      requestFormat: "application/json (CorridorGeocodeRequest)",
      responseFormat: "application/json (Routes & GeocodeResult)",
      classification: hasMaps ? "OFFICIAL_SANDBOX" : "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "GOOGLE_MAPS_API_KEY",
    },
    {
      id: "mock-geolocation-gps",
      provider: "fleet-telematics",
      name: "Fleet GPS & Geolocation Telematics Stream",
      category: "GEOLOCATION",
      endpointPath: "/api/qa/mock/fleet-telematics",
      authMethod: "Connector API Key + HMAC",
      requestFormat: "application/json (TelematicsPing)",
      responseFormat: "application/json (TelemetryIngestAck)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
    {
      id: "mock-route-cuopt",
      provider: "route-optimizer",
      name: "NVIDIA cuOpt / Multi-Stop Route Optimization Engine",
      category: "ROUTE_OPTIMIZATION",
      endpointPath: "/api/qa/mock/route-optimizer",
      authMethod: "Bearer NVIDIA_CUOPT_API_KEY",
      requestFormat: "application/json (VehicleRoutingProblem)",
      responseFormat: "application/json (OptimizedRoutePlan)",
      classification: hasCuOpt ? "OFFICIAL_SANDBOX" : "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "NVIDIA_CUOPT_API_KEY",
    },
    {
      id: "mock-wms-bridge",
      provider: "wms-bridge",
      name: "Warehouse Management System (WMS Inventory & Pick/Pack)",
      category: "WMS",
      endpointPath: "/api/qa/mock/wms-bridge",
      authMethod: "OAuth2 / Connector API Key",
      requestFormat: "application/json (InventorySync / PickTicket)",
      responseFormat: "application/json (WmsSyncResult)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
    {
      id: "mock-erp-sap-netsuite",
      provider: "erp-connector",
      name: "ERP Order & Master Data Bridge (SAP / NetSuite / SQL)",
      category: "ERP",
      endpointPath: "/api/qa/mock/erp-connector",
      authMethod: "Connector API Key / Read-Only Postgres URI",
      requestFormat: "application/json / SQL_DUMP / CSV",
      responseFormat: "application/json (ErpOrderSyncAck)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
    {
      id: "mock-crm-hubspot",
      provider: "crm-connector",
      name: "CRM Customer Account & SLA Sync",
      category: "CRM",
      endpointPath: "/api/qa/mock/crm-connector",
      authMethod: "Bearer Token",
      requestFormat: "application/json (CustomerUpsert)",
      responseFormat: "application/json (CrmSyncResponse)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
    {
      id: "mock-payments-stripe",
      provider: "payment-gateway",
      name: "Freight Settlement & Payment Gateway",
      category: "PAYMENT",
      endpointPath: "/api/qa/mock/payment-gateway",
      authMethod: "Server Secret Key",
      requestFormat: "application/json (PaymentIntent)",
      responseFormat: "application/json (SettlementStatus)",
      classification: "UNIMPLEMENTED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "STRIPE_SECRET_KEY",
    },
    {
      id: "mock-accounting-xero",
      provider: "accounting-ledger",
      name: "Accounting & Invoice Reconciliation Ledger",
      category: "ACCOUNTING",
      endpointPath: "/api/qa/mock/accounting-ledger",
      authMethod: "OAuth2 Bearer",
      requestFormat: "application/json (InvoiceExport)",
      responseFormat: "application/json (LedgerAck)",
      classification: "UNIMPLEMENTED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "ACCOUNTING_API_KEY",
    },
    {
      id: "mock-email-resend",
      provider: "email-service",
      name: "Transactional Email Service (Resend / SMTP)",
      category: "EMAIL",
      endpointPath: "/api/qa/mock/email-service",
      authMethod: "RESEND_API_KEY / SMTP Auth",
      requestFormat: "application/json (EmailPayload)",
      responseFormat: "application/json (DeliveryReceipt)",
      classification: hasMail ? "OFFICIAL_SANDBOX" : "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "RESEND_API_KEY",
    },
    {
      id: "mock-sms-twilio",
      provider: "twilio-voice-sms",
      name: "Twilio Voice Bridge & SMS Alerts",
      category: "SMS",
      endpointPath: "/api/qa/mock/twilio-voice-sms",
      authMethod: "Twilio Basic Auth + X-Twilio-Signature HMAC-SHA1",
      requestFormat: "application/x-www-form-urlencoded",
      responseFormat: "application/xml (TwiML) / application/json",
      classification: hasTwilio ? "OFFICIAL_SANDBOX" : "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "TWILIO_AUTH_TOKEN",
    },
    {
      id: "mock-notifications-omnichannel",
      provider: "notification-hub",
      name: "Omnichannel Notification Hub (WhatsApp / Telegram / Webhooks)",
      category: "NOTIFICATION",
      endpointPath: "/api/qa/mock/notification-hub",
      authMethod: "Webhook Secret / Bot Token",
      requestFormat: "application/json (AlertDispatch)",
      responseFormat: "application/json (NotificationReceipt)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: true,
      sandboxEnvVar: "TELEGRAM_BOT_TOKEN",
    },
    {
      id: "mock-customs-broker",
      provider: "customs-broker",
      name: "Customs & International Freight Declaration API",
      category: "CUSTOMS_FREIGHT",
      endpointPath: "/api/qa/mock/customs-broker",
      authMethod: "mTLS / API Key",
      requestFormat: "application/json (CustomsDeclaration / HSCode)",
      responseFormat: "application/json (ClearanceStatus)",
      classification: "MOCK_SIMULATED",
      hasOfficialSandbox: false,
      sandboxEnvVar: null,
    },
  ];

  return defs.map((d) => ({
    ...d,
    activeFaultMode: "SUCCESS",
    simulatedLatencyMs: 35,
    isProviderDown: false,
    downtimeRequestsRemaining: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    totalCalls: 0,
    failedCalls: 0,
    seenIdempotencyKeys: [],
    recentTraces: [],
  }));
}

function createInitialQaState(): QaStoreState {
  return {
    businesses: [],
    scenarios: buildDefaultScenarios(),
    executions: [],
    bugs: [],
    mocks: buildDefaultMockEndpoints(),
    auditLogs: [],
  };
}

function getQaPgPool(): Pool | null {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (globalForQa.qaPgUnavailableUntil && Date.now() < globalForQa.qaPgUnavailableUntil) {
    return null;
  }
  if (!globalForQa.qaPool) {
    globalForQa.qaPool = new Pool({
      connectionString: url,
      max: 4,
      connectionTimeoutMillis: 2500,
    });
  }
  return globalForQa.qaPool;
}

const QA_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS qa_simulated_businesses (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL UNIQUE,
  org_slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS qa_test_scenarios (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  suite_group TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS qa_test_executions (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  suite_key TEXT NOT NULL,
  sandbox_id TEXT,
  status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS qa_test_step_results (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL REFERENCES qa_test_executions(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  status TEXT NOT NULL,
  payload JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS qa_bug_reports (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS qa_mock_endpoints (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS qa_admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

async function ensureQaPgSchema(pool: Pool): Promise<boolean> {
  if (globalForQa.qaPgSchemaReady) return true;
  try {
    await pool.query(QA_SCHEMA_DDL);
    globalForQa.qaPgSchemaReady = true;
    return true;
  } catch {
    globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    return false;
  }
}

function readLocalQaState(): QaStoreState {
  try {
    if (existsSync(QA_STORE_PATH)) {
      const raw = JSON.parse(readFileSync(QA_STORE_PATH, "utf8")) as Partial<QaStoreState>;
      const initial = createInitialQaState();
      const existingScenarios =
        Array.isArray(raw.scenarios) && raw.scenarios.length > 0 ? raw.scenarios : initial.scenarios;
      const existingIds = new Set(existingScenarios.map((s) => s.id));
      const mergedScenarios = [
        ...existingScenarios,
        ...initial.scenarios.filter((s) => !existingIds.has(s.id)),
      ];
      return {
        businesses: Array.isArray(raw.businesses) ? raw.businesses : [],
        scenarios: mergedScenarios,
        executions: Array.isArray(raw.executions) ? raw.executions : [],
        bugs: Array.isArray(raw.bugs) ? raw.bugs : [],
        mocks:
          Array.isArray(raw.mocks) && raw.mocks.length > 0
            ? raw.mocks
            : initial.mocks,
        auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
      };
    }
  } catch {
    // Recreate cleanly if corrupt
  }
  const fresh = createInitialQaState();
  writeLocalQaState(fresh);
  return fresh;
}

function writeLocalQaState(state: QaStoreState): void {
  const tmpPath = `${QA_STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: "utf8", mode: 0o600 });
  renameSync(tmpPath, QA_STORE_PATH);
}

export async function loadQaState(): Promise<QaStoreState> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      const [biz, scn, exe, bugs, mocks, audits] = await Promise.all([
        pool.query<{ payload: SimulatedBusinessRecord }>(
          `SELECT payload FROM qa_simulated_businesses ORDER BY created_at DESC`,
        ),
        pool.query<{ payload: TestScenarioRecord }>(
          `SELECT payload FROM qa_test_scenarios ORDER BY updated_at DESC`,
        ),
        pool.query<{ payload: TestExecutionRecord }>(
          `SELECT payload FROM qa_test_executions ORDER BY started_at DESC LIMIT 250`,
        ),
        pool.query<{ payload: BugReportRecord }>(
          `SELECT payload FROM qa_bug_reports ORDER BY updated_at DESC LIMIT 250`,
        ),
        pool.query<{ payload: MockEndpointRecord }>(
          `SELECT payload FROM qa_mock_endpoints ORDER BY provider ASC`,
        ),
        pool.query<{ payload: AdminAuditLogRecord }>(
          `SELECT payload FROM qa_admin_audit_logs ORDER BY created_at DESC LIMIT 200`,
        ),
      ]);

      let scenarios = scn.rows.map((r) => r.payload);
      if (scenarios.length === 0) {
        scenarios = buildDefaultScenarios();
        for (const s of scenarios) {
          await pool.query(
            `INSERT INTO qa_test_scenarios (id, category, suite_group, payload, updated_at)
             VALUES ($1, $2, $3, $4::jsonb, NOW()) ON CONFLICT (id) DO NOTHING`,
            [s.id, s.category, s.suiteGroup, JSON.stringify(s)],
          );
        }
      }

      let mockRows = mocks.rows.map((r) => r.payload);
      if (mockRows.length === 0) {
        mockRows = buildDefaultMockEndpoints();
        for (const m of mockRows) {
          await pool.query(
            `INSERT INTO qa_mock_endpoints (id, provider, payload, updated_at)
             VALUES ($1, $2, $3::jsonb, NOW()) ON CONFLICT (id) DO NOTHING`,
            [m.id, m.provider, JSON.stringify(m)],
          );
        }
      }

      return {
        businesses: biz.rows.map((r) => r.payload),
        scenarios,
        executions: exe.rows.map((r) => r.payload),
        bugs: bugs.rows.map((r) => r.payload),
        mocks: mockRows,
        auditLogs: audits.rows.map((r) => r.payload),
      };
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  return readLocalQaState();
}

export async function saveBusinessRecord(record: SimulatedBusinessRecord): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_simulated_businesses (id, org_id, org_slug, status, payload, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7::timestamptz)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
        [
          record.id,
          record.orgId,
          record.orgSlug,
          record.status,
          JSON.stringify(record),
          record.createdAt,
          record.updatedAt,
        ],
      );
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  const idx = state.businesses.findIndex((b) => b.id === record.id);
  if (idx >= 0) state.businesses[idx] = record;
  else state.businesses.unshift(record);
  writeLocalQaState(state);
}

export async function deleteBusinessRecord(id: string): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(`DELETE FROM qa_simulated_businesses WHERE id = $1`, [id]);
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  state.businesses = state.businesses.filter((b) => b.id !== id);
  writeLocalQaState(state);
}

export async function saveScenarioRecord(record: TestScenarioRecord): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_test_scenarios (id, category, suite_group, payload, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)
         ON CONFLICT (id) DO UPDATE SET category = EXCLUDED.category, suite_group = EXCLUDED.suite_group, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
        [record.id, record.category, record.suiteGroup, JSON.stringify(record), record.updatedAt],
      );
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  const idx = state.scenarios.findIndex((s) => s.id === record.id);
  if (idx >= 0) state.scenarios[idx] = record;
  else state.scenarios.unshift(record);
  writeLocalQaState(state);
}

export async function deleteScenarioRecord(id: string): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(`DELETE FROM qa_test_scenarios WHERE id = $1`, [id]);
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  state.scenarios = state.scenarios.filter((s) => s.id !== id);
  writeLocalQaState(state);
}

export async function saveExecutionRecord(record: TestExecutionRecord): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_test_executions (id, category, suite_key, sandbox_id, status, started_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, payload = EXCLUDED.payload`,
        [
          record.id,
          record.category,
          record.suiteKey,
          record.sandboxId,
          record.status,
          record.startedAt,
          JSON.stringify(record),
        ],
      );
      await pool.query(`DELETE FROM qa_test_step_results WHERE execution_id = $1`, [record.id]);
      for (const step of record.steps) {
        await pool.query(
          `INSERT INTO qa_test_step_results (id, execution_id, step_order, status, payload)
           VALUES ($1, $2, $3, $4, $5::jsonb) ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, payload = EXCLUDED.payload`,
          [step.id, record.id, step.stepOrder, step.status, JSON.stringify(step)],
        );
      }
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  const idx = state.executions.findIndex((e) => e.id === record.id);
  if (idx >= 0) state.executions[idx] = record;
  else state.executions.unshift(record);
  if (state.executions.length > 300) {
    state.executions = state.executions.slice(0, 300);
  }
  writeLocalQaState(state);
}

export async function saveBugRecord(record: BugReportRecord): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_bug_reports (id, execution_id, severity, status, payload, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)
         ON CONFLICT (id) DO UPDATE SET severity = EXCLUDED.severity, status = EXCLUDED.status, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
        [
          record.id,
          record.executionId,
          record.severity,
          record.status,
          JSON.stringify(record),
          record.updatedAt,
        ],
      );
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  const idx = state.bugs.findIndex((b) => b.id === record.id);
  if (idx >= 0) state.bugs[idx] = record;
  else state.bugs.unshift(record);
  writeLocalQaState(state);
}

export async function saveMockEndpointRecord(record: MockEndpointRecord): Promise<void> {
  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_mock_endpoints (id, provider, payload, updated_at)
         VALUES ($1, $2, $3::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        [record.id, record.provider, JSON.stringify(record)],
      );
      return;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  const idx = state.mocks.findIndex((m) => m.id === record.id || m.provider === record.provider);
  if (idx >= 0) state.mocks[idx] = record;
  else state.mocks.push(record);
  writeLocalQaState(state);
}

export async function recordQaAdminAudit(input: {
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  detail: string;
  origin?: string | null;
}): Promise<AdminAuditLogRecord> {
  const entry: AdminAuditLogRecord = {
    id: `qaa-${randomUUID().slice(0, 8)}`,
    actorEmail: input.actorEmail,
    actorRole: input.actorRole,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    detail: input.detail,
    origin: input.origin ?? null,
    createdAt: new Date().toISOString(),
  };

  const pool = getQaPgPool();
  if (pool && (await ensureQaPgSchema(pool))) {
    try {
      await pool.query(
        `INSERT INTO qa_admin_audit_logs (id, actor_email, action, payload, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5::timestamptz)`,
        [entry.id, entry.actorEmail, entry.action, JSON.stringify(entry), entry.createdAt],
      );
      return entry;
    } catch {
      globalForQa.qaPgUnavailableUntil = Date.now() + 30_000;
    }
  }
  const state = readLocalQaState();
  state.auditLogs.unshift(entry);
  if (state.auditLogs.length > 250) state.auditLogs = state.auditLogs.slice(0, 250);
  writeLocalQaState(state);
  return entry;
}

export function resetQaStoreForTests(): void {
  writeLocalQaState(createInitialQaState());
}

/**
 * Validates bug status transitions.
 * CRITICAL RULE: A bug can NEVER be marked RESOLVED without a verified passing retest execution ID.
 */
export function validateBugStatusTransition(
  bug: BugReportRecord,
  nextStatus: BugStatus,
  verifiedRetestExecutionId?: string | null,
): { ok: true } | { ok: false; error: string } {
  if (nextStatus === "RESOLVED") {
    const retestId = verifiedRetestExecutionId ?? bug.verifiedRetestExecutionId;
    if (!retestId) {
      return {
        ok: false,
        error:
          "Cannot mark issue as Resolved without a verified passing retest execution. Run a Retest first.",
      };
    }
  }
  return { ok: true };
}

/**
 * Pure, honest Production Readiness Assessment calculator.
 * Evaluates all 14 required enterprise dimensions and enforces hard blocking gates
 * so critical failures ALWAYS yield NOT_READY regardless of overall pass rate.
 */
export function computeProductionReadiness(state: QaStoreState): ProductionReadinessReport {
  const { executions, bugs, mocks } = state;

  const byCat = (cats: TestExecutionRecord["category"][]) =>
    executions.filter((e) => cats.includes(e.category));

  const openBugs = bugs.filter((b) => b.status !== "RESOLVED");
  const criticalOpenBugs = openBugs.filter((b) => b.severity === "CRITICAL");

  const blockingFailures: ProductionReadinessReport["blockingFailures"] = [];

  const checkDim = (
    key: string,
    label: string,
    cats: TestExecutionRecord["category"][],
    options: {
      isHardBlockerCategory?: boolean;
      partialNote?: string;
      customEvaluated?: { passed: number; failed: number; detail: string; coverage?: "TESTED" | "PARTIAL" | "UNTESTED" };
    } = {},
  ): ReadinessDimension => {
    const runs = byCat(cats);
    const passedRuns = options.customEvaluated
      ? options.customEvaluated.passed
      : runs.filter((r) => r.status === "PASSED").length;
    const failedRuns = options.customEvaluated
      ? options.customEvaluated.failed
      : runs.filter((r) => r.status === "FAILED" || r.status === "BLOCKED").length;
    const latest = runs[0];

    const catOpenCritical = openBugs.filter(
      (b) => cats.includes(b.category) && b.severity === "CRITICAL",
    );

    if (passedRuns === 0 && failedRuns === 0) {
      return {
        key,
        label,
        coverage: options.customEvaluated?.coverage ?? (options.partialNote ? "PARTIAL" : "UNTESTED"),
        status: "UNTESTED",
        blocking: false,
        passedRuns: 0,
        failedRuns: 0,
        detail:
          options.customEvaluated?.detail ??
          options.partialNote ??
          "No verification executions recorded yet.",
      };
    }

    const latestFailed = latest && (latest.status === "FAILED" || latest.status === "BLOCKED");
    const hasBlockingFailure = Boolean(
      options.isHardBlockerCategory && (catOpenCritical.length > 0 || latestFailed),
    );

    if (hasBlockingFailure) {
      const reason =
        catOpenCritical[0]?.title ??
        latest?.summary ??
        `Latest ${label} verification failed.`;
      const firstFailedStep = latest?.steps.find((s) => s.status === "FAILED");
      const recommendation =
        catOpenCritical[0]?.suggestedInvestigation ||
        firstFailedStep?.recommendation ||
        diagnoseFailure({ component: label, errorMessage: reason }).recommendation;
      blockingFailures.push({
        dimension: label,
        reason,
        recommendation,
        bugId: catOpenCritical[0]?.id,
        executionId: latest?.id,
      });
    }

    const status: ReadinessDimension["status"] =
      hasBlockingFailure || latestFailed
        ? "FAIL"
        : options.partialNote || failedRuns > 0
          ? "WARN"
          : "PASS";

    return {
      key,
      label,
      coverage: options.partialNote ? "PARTIAL" : "TESTED",
      status,
      blocking: hasBlockingFailure,
      passedRuns,
      failedRuns,
      detail:
        options.customEvaluated?.detail ??
        (latest
          ? `Latest run ${latest.status} (${latest.passedSteps}/${latest.totalSteps} assertions passed).${options.partialNote ? ` ${options.partialNote}` : ""}`
          : "Evaluated."),
    };
  };

  // Explicit check for any unresolved CRITICAL security, auth, data corruption, or shipment bugs
  for (const bug of criticalOpenBugs) {
    const alreadyListed = blockingFailures.some((bf) => bf.bugId === bug.id);
    if (
      !alreadyListed &&
      (bug.category === "SECURITY" ||
        bug.category === "DATABASE_INTEGRITY" ||
        bug.category === "LOGISTICS_OPERATIONS" ||
        bug.category === "AI_AGENT" ||
        bug.category === "AI_ORCHESTRATOR")
    ) {
      blockingFailures.push({
        dimension: bug.failedComponent,
        reason: `Unresolved CRITICAL failure: ${bug.title}`,
        recommendation:
          bug.suggestedInvestigation ||
          diagnoseFailure({ component: bug.failedComponent, title: bug.title, errorMessage: bug.errorMessage }).recommendation,
        bugId: bug.id,
        executionId: bug.executionId,
      });
    }
  }

  const liveOrSandboxMocks = mocks.filter(
    (m) => m.classification === "REAL_PRODUCTION" || m.classification === "OFFICIAL_SANDBOX",
  ).length;
  const unimplMocks = mocks.filter((m) => m.classification === "UNIMPLEMENTED").length;

  const dimensions: ReadinessDimension[] = [
    checkDim("app_functionality", "1. Application Functionality", ["REGRESSION", "BUSINESS_SIMULATION"], {
      partialNote: "Core logistics modules implemented; dedicated AP/AR Finance, HR Payroll & Procurement PO modules remain unimplemented.",
    }),
    checkDim("module_integration", "2. Module Integration", ["LOGISTICS_OPERATIONS", "WORKFLOW"]),
    checkDim("logistics_workflow", "3. Logistics Workflow Reliability", ["LOGISTICS_OPERATIONS"], {
      isHardBlockerCategory: true,
    }),
    checkDim("ai_agent_reliability", "4. AI Agent Reliability", ["AI_AGENT"], {
      isHardBlockerCategory: true,
    }),
    checkDim("ai_orchestrator_reliability", "5. AI Orchestrator Reliability", ["AI_ORCHESTRATOR"], {
      isHardBlockerCategory: true,
    }),
    checkDim("api_integration_readiness", "6. API Integration Readiness", ["API_INTEGRATION"], {
      partialNote: `${liveOrSandboxMocks} official sandbox/live configured, ${unimplMocks} external providers unimplemented (tested via stateful mocks).`,
    }),
    checkDim("tenant_isolation", "7. Tenant Isolation", ["SECURITY"], {
      isHardBlockerCategory: true,
    }),
    checkDim("security", "8. Security & Access Control", ["SECURITY"], {
      isHardBlockerCategory: true,
    }),
    checkDim("database_integrity", "9. Database Integrity", ["DATABASE_INTEGRITY"], {
      isHardBlockerCategory: true,
    }),
    checkDim("performance", "10. Performance & Load Resilience", ["PERFORMANCE"]),
    checkDim("error_handling", "11. Error Handling & Fault Recovery", ["API_INTEGRATION", "WORKFLOW", "LOGISTICS_OPERATIONS"]),
    {
      key: "backup_recovery",
      label: "12. Backup & Recovery",
      coverage: "PARTIAL",
      status: process.env.DATABASE_URL ? "WARN" : "UNTESTED",
      blocking: false,
      passedRuns: 0,
      failedRuns: 0,
      detail: process.env.DATABASE_URL
        ? "PostgreSQL configured; automated PITR restore drills must be verified on production infrastructure."
        : "Running on local fallback store; managed PostgreSQL backup/restore verification not yet executed.",
    },
    {
      key: "monitoring_logging",
      label: "13. Monitoring & Audit Logging",
      coverage: state.auditLogs.length > 0 ? "TESTED" : "PARTIAL",
      status: state.auditLogs.length > 0 ? "PASS" : "WARN",
      blocking: false,
      passedRuns: state.auditLogs.length > 0 ? 1 : 0,
      failedRuns: 0,
      detail:
        state.auditLogs.length > 0
          ? `${state.auditLogs.length} immutable admin audit entries recorded; structured execution logs active.`
          : "Audit logging infrastructure enabled; execute QA operations to generate audit trail evidence.",
    },
    checkDim("user_experience", "14. Browser & User Experience", ["BROWSER_UX"]),
  ];

  const testedCount = dimensions.filter((d) => d.coverage === "TESTED").length;
  const partialCount = dimensions.filter((d) => d.coverage === "PARTIAL").length;
  const untestedCount = dimensions.filter((d) => d.coverage === "UNTESTED").length;
  const failedDimCount = dimensions.filter((d) => d.status === "FAIL").length;
  const warnDimCount = dimensions.filter((d) => d.status === "WARN").length;

  let verdict: ReadinessVerdict;
  let verdictLabel: string;
  let explanation: string;

  if (blockingFailures.length > 0 || failedDimCount > 0 || testedCount === 0) {
    verdict = "NOT_READY";
    verdictLabel = "A. NOT READY";
    if (blockingFailures.length > 0) {
      const uniqueDims = Array.from(new Set(blockingFailures.map((b) => b.dimension)));
      explanation = `Blocked by ${blockingFailures.length} hard readiness gate failure(s): ${uniqueDims.join(", ")}. Resolve and retest before advancing.`;
    } else if (testedCount === 0) {
      explanation =
        "No core test suites have been executed yet. Execute Business, Operations, AI, Security, Database, and Performance suites to establish evidence.";
    } else {
      explanation = `${failedDimCount} readiness dimension(s) have unresolved failures. Retest after fixing defects.`;
    }
  } else if (untestedCount > 3 || openBugs.some((b) => b.severity === "HIGH")) {
    verdict = "READY_WITH_OUTSTANDING_LIMITATIONS";
    verdictLabel = "B. READY WITH OUTSTANDING LIMITATIONS";
    explanation = `${testedCount} of 14 dimensions verified with zero hard blockers, but ${untestedCount} dimension(s) remain untested and ${openBugs.filter((b) => b.severity === "HIGH").length} high-priority issue(s) remain open.`;
  } else if (untestedCount > 0 || partialCount > 2 || warnDimCount > 0 || !process.env.DATABASE_URL) {
    verdict = "READY_FOR_CONTROLLED_PILOT";
    verdictLabel = "C. READY FOR CONTROLLED PILOT";
    explanation = `All critical blocking gates (Tenant Isolation, Security, Database Integrity, Logistics Workflows, AI Agents) passed with zero critical defects. ${partialCount} partial/external-sandbox limitation(s) remain before broad GA.`;
  } else {
    verdict = "READY_FOR_PRODUCTION_DEPLOYMENT";
    verdictLabel = "D. READY FOR PRODUCTION DEPLOYMENT, SUBJECT TO FINAL HUMAN REVIEW";
    explanation =
      "All critical and non-critical readiness dimensions passed verification with zero open blocking or high-priority issues. Final human sign-off required prior to deployment.";
  }

  return {
    verdict,
    verdictLabel,
    evaluatedAt: new Date().toISOString(),
    explanation,
    blockingFailures,
    testedCount,
    partialCount,
    untestedCount,
    dimensions,
  };
}

export function computeQaDashboardSummary(state: QaStoreState): QaDashboardSummary {
  const { executions, scenarios, bugs, businesses } = state;
  const readiness = computeProductionReadiness(state);

  const totalExecuted = executions.length;
  const passed = executions.filter((e) => e.status === "PASSED").length;
  const failed = executions.filter((e) => e.status === "FAILED").length;
  const blocked = executions.filter((e) => e.status === "BLOCKED").length;
  const running = executions.filter((e) => e.status === "RUNNING" || e.status === "PENDING").length;
  const notYetExecuted = scenarios.filter((s) => s.lastStatus === "NOT_TESTED").length;

  const openBugs = bugs.filter((b) => b.status !== "RESOLVED");
  const criticalIssues = openBugs.filter((b) => b.severity === "CRITICAL").length;
  const highPriorityIssues = openBugs.filter((b) => b.severity === "HIGH").length;
  const securityVulnerabilities = openBugs.filter((b) => b.category === "SECURITY").length;

  const rateFor = (cats: TestExecutionRecord["category"][]): number | null => {
    const matching = executions.filter(
      (e) => cats.includes(e.category) && (e.status === "PASSED" || e.status === "FAILED"),
    );
    if (matching.length === 0) return null;
    const okCount = matching.filter((e) => e.status === "PASSED").length;
    return Math.round((okCount / matching.length) * 100);
  };

  const perfRuns = executions.filter(
    (e) => e.category === "PERFORMANCE" && typeof e.metrics?.avgLatencyMs === "number",
  );
  const avgApiLatencyMs =
    perfRuns.length > 0
      ? Math.round(
          perfRuns.reduce((sum, r) => sum + Number(r.metrics.avgLatencyMs ?? 0), 0) /
            perfRuns.length,
        )
      : null;

  const latest = executions[0] ?? null;

  return {
    totalExecuted,
    passed,
    failed,
    blocked,
    running,
    notYetExecuted,
    criticalIssues,
    highPriorityIssues,
    securityVulnerabilities,
    aiAgentPassRate: rateFor(["AI_AGENT", "AI_ORCHESTRATOR"]),
    integrationReliabilityRate: rateFor(["API_INTEGRATION"]),
    workflowSuccessRate: rateFor(["WORKFLOW", "LOGISTICS_OPERATIONS"]),
    avgApiLatencyMs,
    latestExecutionAt: latest?.startedAt ?? null,
    latestExecutionTitle: latest?.title ?? null,
    activeSandboxes: businesses.filter((b) => b.status === "ACTIVE").length,
    readinessVerdict: readiness.verdict,
    readinessVerdictLabel: readiness.verdictLabel,
  };
}

export function severityRank(sev: BugSeverity): number {
  switch (sev) {
    case "CRITICAL":
      return 4;
    case "HIGH":
      return 3;
    case "MEDIUM":
      return 2;
    case "LOW":
    default:
      return 1;
  }
}
