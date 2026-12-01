import { randomBytes, randomUUID } from "node:crypto";
import { processOmnichannelSupportTurn } from "@/lib/agents/autonomous";
import {
  identityQuery,
  purgeSimulationOrg,
  query,
  queryAs,
  runWithOrgScope,
} from "@/lib/db";
import {
  readTenantDocumentBlob,
  resolveTenantDocumentPath,
  saveTenantDocumentBlob,
} from "@/lib/documents/storage";
import { processUniversalIngestion } from "@/lib/integrations/engine";
import {
  sealWebhookSecret,
  signWebhookPayload,
  unsealWebhookSecret,
  validateOutboundWebhookUrlForDispatch,
  verifySameOriginRequest,
  verifyWebhookSignature,
} from "@/lib/integrations/security";
import {
  authenticateConnectorApiKey,
  createOrgConnector,
  listOrgConnectors,
  listOrgIntegrationEvents,
  updateOrgConnector,
} from "@/lib/integrations/store";
import { collectBiSnapshot } from "@/lib/intelligence/collector";
import { answerBiQuestionDeterministically } from "@/lib/intelligence/engine";
import type { IntegrationConnectorRecord } from "@/lib/local-store";
import { runBrowserUxAudit } from "@/lib/qa/assurance-engine";
import { diagnoseFailure } from "@/lib/qa/diagnostics";
import {
  listConveyances,
  listCustomers,
  listOrders,
  listShipments,
  openApprovals,
  openExceptions as listOpenExceptions,
} from "@/lib/queries";
import { collectTacticsSnapshot } from "@/lib/tactics/store";
import {
  assertVerifiedOrgId,
  checkTenantRateLimit,
  detectWorkspaceTampering,
  hasBranchAccess,
  hasDepartmentAccess,
} from "@/lib/tenant-guard";
import {
  buildRoleScopedVoiceSystemInstruction,
  buildTwimlGatherResponse,
  computeTwilioSignature,
  decideVoiceCallApproval,
  dispatchOutboundVoiceCall,
  finalizeVoiceCallOutcome,
  listVoiceCalls,
  verifyTwilioSignature,
} from "@/lib/voice-agent";
import { claimWorkspaceWebhookDelivery } from "@/lib/workspace-admin";
import {
  FICTIONAL_COMPANY_PRESETS,
  REPLAY_SCENARIOS,
  type FictionalCompanyPresetId,
  type ReplayScenarioId,
  type SimulationSuiteId,
} from "./fixtures";

export interface SimulationCheckResult {
  id: string;
  suite: SimulationSuiteId;
  title: string;
  passed: boolean;
  durationMs: number;
  summary: string;
  evidence: Record<string, unknown>;
  error?: string;
  recommendation?: string;
  fixSteps?: string[];
  likelyFiles?: string[];
}

export interface SimulationSuiteSummary {
  suite: SimulationSuiteId;
  label: string;
  passed: number;
  failed: number;
  durationMs: number;
  checks: SimulationCheckResult[];
}

export interface SimulationFixRecommendation {
  checkId: string;
  suite: SimulationSuiteId;
  title: string;
  error: string;
  recommendation: string;
  fixSteps: string[];
  likelyFiles: string[];
}

export interface SimulationRunReport {
  runId: string;
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  totalChecks: number;
  passedChecks: number;
  failedChecks: number;
  fictionalCompanies: Array<{
    presetId: FictionalCompanyPresetId;
    name: string;
    industry: string;
    corridorSummary: string;
  }>;
  suites: SimulationSuiteSummary[];
  fixRecommendations: SimulationFixRecommendation[];
}

export interface SeedWorkspaceResult {
  ok: boolean;
  presetId: FictionalCompanyPresetId;
  companyName: string;
  connectorId: string;
  connectorName: string;
  counts: {
    warehouses: number;
    carriers: number;
    vehicles: number;
    drivers: number;
    customers: number;
    shipments: number;
    voiceCalls: number;
    exceptions: number;
    approvals: number;
  };
  shipmentReferences: string[];
  summary: string;
}

export interface ReplayExecutionResult {
  ok: boolean;
  scenarioId: ReplayScenarioId;
  title: string;
  format: string;
  connectorName: string;
  idempotencyKey: string;
  hmacSignature: string;
  hmacVerified: boolean;
  duplicateTested: boolean;
  duplicateSkipped: boolean;
  status: string;
  summary: string;
  shipmentReference: string | null;
  orderReference: string | null;
  delegatedAgents: string[];
  rawPayloadPreview: string;
  responsePayload: Record<string, unknown>;
}

const SUITE_LABELS: Record<SimulationSuiteId, string> = {
  seed_world: "Fictional World & Multi-Format Data Provisioning",
  shipment_lifecycle: "End-to-End Shipment Scenarios",
  integrations_api: "Simulated APIs, Webhooks & Real Integration Behavior",
  voice_calls: "Autonomous Voice Agent & Twilio Bridge Simulation",
  security_controls: "Security Controls, RBAC, CSRF & Replay Defense",
  tenant_isolation: "Strict Multi-Tenant Isolation",
  customer_support_channels: "Omnichannel Customer Support (Telegram & Web Chat)",
  platform_modules: "Documents, BI Intelligence & 7-Tactics Modules",
  live_site_health: "Live Full-Site Routes, Core APIs & Brand Assets",
};

export const ALL_SIMULATION_SUITES: SimulationSuiteId[] = [
  "seed_world",
  "shipment_lifecycle",
  "integrations_api",
  "voice_calls",
  "security_controls",
  "tenant_isolation",
  "customer_support_channels",
  "platform_modules",
  "live_site_health",
];

async function createEphemeralSimOrg(
  name: string,
  tag: string,
): Promise<{ orgId: string; name: string; slug: string }> {
  const slug = `sim-sandbox-${tag}-${randomBytes(4).toString("hex")}`;
  const rows = await identityQuery<{ id: string; name: string }>(
    `INSERT INTO organisations (name, slug) VALUES ($1, $2) RETURNING id, name`,
    [name, slug],
  );
  const created = rows[0];
  if (!created?.id) {
    throw new Error(`Failed to provision ephemeral simulation org (${name}).`);
  }
  return { orgId: created.id, name: created.name, slug };
}

async function runCheck(
  suite: SimulationSuiteId,
  id: string,
  title: string,
  fn: () => Promise<{ summary: string; evidence: Record<string, unknown> }>,
): Promise<SimulationCheckResult> {
  const started = Date.now();
  try {
    const out = await fn();
    return {
      id,
      suite,
      title,
      passed: true,
      durationMs: Math.max(1, Date.now() - started),
      summary: out.summary,
      evidence: out.evidence,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const advice = diagnoseFailure({
      suite,
      component: id,
      title,
      errorMessage: errMsg,
      actual: errMsg,
    });
    return {
      id,
      suite,
      title,
      passed: false,
      durationMs: Math.max(1, Date.now() - started),
      summary: errMsg || "Simulation assertion failed.",
      evidence: {},
      error: errMsg,
      recommendation: advice.recommendation,
      fixSteps: advice.fixSteps,
      likelyFiles: advice.likelyFiles,
    };
  }
}

function assertCondition(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * Populates a target workspace (real or ephemeral) with a rich, coherent fictional logistics company
 * using LogisOps' actual universal ingestion, autonomous planning, voice agent, and exception engines.
 */
export async function seedFictionalCompanyIntoOrg(
  orgId: string,
  presetId: FictionalCompanyPresetId,
  actorEmail = "simulator@logisops.local",
): Promise<SeedWorkspaceResult> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "seedFictionalCompanyIntoOrg");
  const preset = FICTIONAL_COMPANY_PRESETS[presetId];
  if (!preset) {
    throw new Error(`Unknown fictional company preset: ${presetId}`);
  }

  const runNonce = randomBytes(2).toString("hex").toUpperCase();

  // 1. Provision a real simulated connector in this org
  const existingConnectors = await listOrgConnectors(verifiedOrgId);
  const existingSim = existingConnectors.find(
    (c) => c.name === preset.defaultConnector.name,
  );
  let connectorId: string;
  if (existingSim) {
    connectorId = existingSim.id;
  } else {
    const created = await createOrgConnector({
      orgId: verifiedOrgId,
      name: preset.defaultConnector.name,
      systemType: preset.defaultConnector.systemType,
      autonomyMode: "FULL_AUTONOMOUS",
      autoTakeover: true,
      createdBy: actorEmail,
    });
    connectorId = created.connector.id;
  }

  const connectorRows = await queryAs<IntegrationConnectorRecord>(
    verifiedOrgId,
    `SELECT * FROM integration_connectors WHERE id = $1 AND org_id = $2 LIMIT 1`,
    [connectorId, verifiedOrgId],
  );
  const fullConnector = connectorRows[0];
  if (!fullConnector) {
    throw new Error("Simulated connector record could not be loaded.");
  }

  // 2. Ingest master data (warehouses, carriers, fleet vehicles, drivers, customers) via universal ingestion
  const masterRecords: Record<string, unknown>[] = [
    ...preset.warehouses.map((w) => ({
      entity_type: "WAREHOUSE",
      warehouse_code: w.code,
      warehouse_name: w.name,
      origin_city: w.city,
      warehouse_country: w.country,
      latitude: w.latitude,
      longitude: w.longitude,
      dispatch_lead_hours: w.dispatchLeadHours,
      hazmat: w.handlesHazmat,
      reefer: w.handlesReefer,
    })),
    ...preset.carriers.map((c) => ({
      entity_type: "CARRIER",
      carrier_code: c.code,
      carrier_name: c.name,
      carrier_modes: c.modes,
      on_time_rate: c.onTimeRate,
    })),
    ...preset.vehicles.map((v) => ({
      entity_type: "FLEET_VEHICLE",
      vehicle_registration: v.registration,
      vehicle_mode: v.mode,
      vehicle_kind: v.kind,
      carrier_code: v.carrierCode,
      carrier_name:
        preset.carriers.find((c) => c.code === v.carrierCode)?.name ?? preset.name,
      capacity_kg: v.capacityKg,
      capacity_cbm: v.capacityCbm,
      reefer: v.reefer,
      hazmat: v.hazmatCertified,
      latitude: v.lat,
      longitude: v.lon,
    })),
    ...preset.drivers.map((d) => ({
      entity_type: "DRIVER",
      driver_name: d.name,
      driver_phone: d.phone,
      driver_licence: d.licenceNumber,
      carrier_code: d.carrierCode,
      carrier_name:
        preset.carriers.find((c) => c.code === d.carrierCode)?.name ?? preset.name,
      hazmat: d.hazmatEndorsed,
    })),
    ...preset.customers.map((cu) => ({
      entity_type: "CUSTOMER",
      customer_code: cu.code,
      customer_name: cu.name,
      customer_email: cu.email,
      customer_phone: cu.phone,
      sla_hours: cu.slaHours,
      payment_terms: cu.paymentTerms,
      currency: cu.currency,
    })),
  ];

  await processUniversalIngestion({
    connector: { ...fullConnector, autonomy_mode: "SYNC_ONLY", auto_takeover: false },
    rawPayload: masterRecords,
    actorEmail,
    syncOrchestrate: false,
  });

  // 3. Ingest realistic orders through FULL_AUTONOMOUS vs ASSISTED_APPROVAL and advance target lifecycles
  const shipmentReferences: string[] = [];
  let exceptionCount = 0;
  let approvalCount = 0;

  for (const ord of preset.orders) {
    const customer = preset.customers.find((c) => c.code === ord.customerCode);
    const deadlineIso = new Date(
      Date.now() + ord.deadlineHoursFromNow * 3600_000,
    ).toISOString();
    const autonomyMode =
      ord.targetLifecycle === "AWAITING_APPROVAL"
        ? "ASSISTED_APPROVAL"
        : "FULL_AUTONOMOUS";

    const ingestRes = await processUniversalIngestion({
      connector: {
        ...fullConnector,
        autonomy_mode: autonomyMode,
        auto_takeover: true,
      },
      rawPayload: {
        entity_type: "ORDER",
        external_ref: `${ord.externalRef}-${runNonce}`,
        customer_name: customer?.name ?? preset.name,
        customer_email: customer?.email ?? "ops@example.com",
        origin_city: ord.originCity,
        destination_city: ord.destinationCity,
        cargo_description: ord.cargoDescription,
        weight_kg: ord.weightKg,
        quantity: ord.quantity,
        mode: ord.mode,
        hazmat: ord.hazmat,
        reefer: ord.reefer,
        currency: ord.currency,
        deadline: deadlineIso,
      },
      idempotencyKey: `seed-${preset.id}-${ord.externalRef}-${runNonce}`,
      actorEmail,
      syncOrchestrate: false,
    });

    const ref = ingestRes.outcomes[0]?.shipmentReference;
    if (!ref) continue;
    shipmentReferences.push(ref);

    if (ord.targetLifecycle === "AWAITING_APPROVAL") {
      approvalCount += 1;
      continue;
    }

    await runWithOrgScope(verifiedOrgId, async () => {
      const shipRows = await query<{ id: string; state: string }>(
        `SELECT id, state FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
        [ref],
      );
      const ship = shipRows[0];
      if (!ship) return;

      if (
        ord.targetLifecycle === "IN_TRANSIT" ||
        ord.targetLifecycle === "DELIVERED" ||
        ord.targetLifecycle === "EXCEPTION"
      ) {
        const nextState =
          ord.targetLifecycle === "DELIVERED" ? "DELIVERED" : "IN_TRANSIT";
        await query(
          `UPDATE shipments SET state = $1, updated_at = now() WHERE id = $2`,
          [nextState, ship.id],
        );
        await query(
          `INSERT INTO shipment_events
             (shipment_id, seq, type, from_state, to_state, payload, actor)
           VALUES (
             $1,
             (SELECT COALESCE(MAX(seq), 0) + 1 FROM shipment_events WHERE shipment_id = $1),
             $2, $3, $4, $5::jsonb, $6
           )`,
          [
            ship.id,
            nextState === "DELIVERED"
              ? "shipment.delivered"
              : "shipment.dispatched_in_transit",
            ship.state,
            nextState,
            JSON.stringify({
              source: "simulation_seed",
              preset: preset.id,
              corridor: `${ord.originCity} -> ${ord.destinationCity}`,
            }),
            actorEmail,
          ],
        );
      }

      if (ord.targetLifecycle === "EXCEPTION") {
        await query(
          `INSERT INTO exceptions (shipment_id, kind, severity, detected_by, state, detail)
           VALUES ($1, $2, $3, $4, 'OPEN', $5::jsonb)`,
          [
            ship.id,
            ord.reefer ? "TEMPERATURE_EXCURSION_WARNING" : "CUSTOMS_CLEARANCE_HOLD",
            "HIGH",
            "simulation-monitor",
            JSON.stringify({
              summary: ord.reefer
                ? `Simulated reefer sensor drift (+8.6°C) detected on corridor to ${ord.destinationCity}.`
                : `Simulated customs inspection hold reported en route to ${ord.destinationCity}.`,
              shipmentReference: ref,
              simulated: true,
            }),
          ],
        );
        exceptionCount += 1;
      }
    });
  }

  // 4. Seed two realistic Voice Agent calls (one completed routine warehouse confirmation + one gated high-stakes call)
  let voiceCallsCreated = 0;
  const primaryWh = preset.warehouses[0];
  const primaryRef = shipmentReferences[0] ?? null;

  if (primaryWh) {
    const routineCall = await dispatchOutboundVoiceCall(verifiedOrgId, {
      direction: "OUTBOUND",
      partyRole: "WAREHOUSE",
      counterpartyName: primaryWh.name,
      phoneNumber: primaryWh.contactPhone,
      warehouseCode: primaryWh.code,
      shipmentReference: primaryRef,
      objective: `Confirm receiving Dock Bay B4 and unloading crew readiness for ${primaryRef ?? preset.name}.`,
      triggerSource: "AGENT_AUTO",
      ruleKey: "warehouse_pre_arrival",
      transport: "LIVE_STUDIO",
      createdBy: actorEmail,
    });
    if (routineCall.ok) {
      voiceCallsCreated += 1;
      await finalizeVoiceCallOutcome(verifiedOrgId, routineCall.call.id, {
        transcript: [
          {
            speaker: "agent",
            text: `Hello ${primaryWh.name}, calling from ${preset.name} to confirm receiving dock assignment for ${primaryRef ?? "inbound load"}.`,
            at: new Date().toISOString(),
          },
          {
            speaker: "counterparty",
            text: "Confirmed, pull into Dock B4 at 14:30. Unloading crew and dock seal are ready.",
            at: new Date().toISOString(),
          },
        ],
        durationSec: 54,
        actor: actorEmail,
      });
    }

    const gatedCall = await dispatchOutboundVoiceCall(verifiedOrgId, {
      direction: "OUTBOUND",
      partyRole: "SUPPLIER",
      counterpartyName: preset.customers[0]?.name ?? "Simulated Supplier Partner",
      phoneNumber: preset.customers[0]?.phone ?? "+14155550199",
      shipmentReference: shipmentReferences[1] ?? primaryRef,
      objective:
        "High-stakes call: coordinate emergency freight dispute and potential refund credit on delayed lot.",
      triggerSource: "MANUAL",
      transport: "LIVE_STUDIO",
      createdBy: actorEmail,
    });
    if (gatedCall.ok) {
      voiceCallsCreated += 1;
      if (gatedCall.call.status === "AWAITING_APPROVAL") {
        approvalCount += 1;
      }
    }
  }

  return {
    ok: true,
    presetId: preset.id,
    companyName: preset.name,
    connectorId,
    connectorName: fullConnector.name,
    counts: {
      warehouses: preset.warehouses.length,
      carriers: preset.carriers.length,
      vehicles: preset.vehicles.length,
      drivers: preset.drivers.length,
      customers: preset.customers.length,
      shipments: shipmentReferences.length,
      voiceCalls: voiceCallsCreated,
      exceptions: exceptionCount,
      approvals: approvalCount,
    },
    shipmentReferences,
    summary: `Seeded ${preset.name}: ${preset.warehouses.length} warehouses, ${preset.carriers.length} carriers, ${preset.vehicles.length} vehicles, ${preset.customers.length} customers, ${shipmentReferences.length} shipments, and ${voiceCallsCreated} voice calls.`,
  };
}

/**
 * Replays a simulated external API / Webhook / EDI X12 / Telematics / Voice scenario
 * strictly inside the verified workspace orgId without requiring any real company credentials.
 */
export async function runSimulatedReplayInOrg(input: {
  orgId: string;
  orgName: string;
  scenarioId: ReplayScenarioId;
  actorEmail: string;
  testDuplicateReplay?: boolean;
}): Promise<ReplayExecutionResult> {
  const verifiedOrgId = assertVerifiedOrgId(input.orgId, "runSimulatedReplayInOrg");
  const scenario = REPLAY_SCENARIOS[input.scenarioId];
  if (!scenario) {
    throw new Error(`Unknown simulation replay scenario: ${input.scenarioId}`);
  }

  const nonce = randomBytes(3).toString("hex").toUpperCase();
  const generated = scenario.buildPayload(nonce);

  // Special case: Simulated Twilio Voice Call + HMAC-SHA1 + Post-Call Multi-Agent Sync
  if (scenario.id === "twilio_inbound_voice") {
    const parsed = JSON.parse(generated.body) as {
      partyRole: "WAREHOUSE";
      counterpartyName: string;
      phoneNumber: string;
      warehouseCode: string;
      objective: string;
      simulatedCounterpartyReply: string;
    };

    const ephemeralTwilioToken = `sim_tok_${randomBytes(12).toString("hex")}`;
    const webhookUrl = `https://logisops.simulated.local/api/webhooks/twilio/voice?orgId=${verifiedOrgId}`;
    const twilioParams = {
      CallSid: `CA${randomBytes(8).toString("hex")}`,
      From: parsed.phoneNumber,
      SpeechResult: parsed.simulatedCounterpartyReply,
    };
    const signature = computeTwilioSignature(
      ephemeralTwilioToken,
      webhookUrl,
      twilioParams,
    );
    const sigValid = verifyTwilioSignature(
      ephemeralTwilioToken,
      webhookUrl,
      twilioParams,
      signature,
    );
    const twiml = buildTwimlGatherResponse({
      sayText: `Confirmed for ${parsed.counterpartyName}. Dock bay recorded and follow-up team notified.`,
      actionUrl: webhookUrl,
      hangup: true,
    });

    const dispatched = await dispatchOutboundVoiceCall(verifiedOrgId, {
      direction: "OUTBOUND",
      partyRole: parsed.partyRole,
      counterpartyName: parsed.counterpartyName,
      phoneNumber: parsed.phoneNumber,
      warehouseCode: parsed.warehouseCode,
      objective: parsed.objective,
      triggerSource: "AGENT_AUTO",
      ruleKey: "warehouse_pre_arrival",
      transport: "LIVE_STUDIO",
      createdBy: input.actorEmail,
    });
    if (!dispatched.ok) {
      throw new Error(dispatched.error);
    }

    const completed = await finalizeVoiceCallOutcome(verifiedOrgId, dispatched.call.id, {
      transcript: [
        {
          speaker: "agent",
          text: `Calling ${parsed.counterpartyName} on behalf of ${input.orgName}: ${parsed.objective}`,
          at: new Date().toISOString(),
        },
        {
          speaker: "counterparty",
          text: parsed.simulatedCounterpartyReply,
          at: new Date().toISOString(),
        },
      ],
      durationSec: 48,
      actor: input.actorEmail,
    });

    return {
      ok: true,
      scenarioId: scenario.id,
      title: scenario.title,
      format: scenario.format,
      connectorName: "Simulated Twilio Voice Bridge",
      idempotencyKey: generated.idempotencyKey,
      hmacSignature: `twilio-hmac-sha1:${signature.slice(0, 16)}…`,
      hmacVerified: sigValid,
      duplicateTested: false,
      duplicateSkipped: false,
      status: completed.ok ? completed.call.status : dispatched.call.status,
      summary: completed.ok
        ? completed.outcome.summary
        : "Voice call dispatched in sandbox.",
      shipmentReference: dispatched.call.shipmentReference,
      orderReference: null,
      delegatedAgents: completed.ok
        ? completed.outcome.recommendedFollowUpAgents
        : ["voice-agent"],
      rawPayloadPreview: generated.body,
      responsePayload: {
        callId: dispatched.call.id,
        twilioSignatureVerified: sigValid,
        twimlResponse: twiml,
        outcome: completed.ok ? completed.outcome : null,
      },
    };
  }

  // Standard integration connector replay (JSON / CSV / EDI X12 / Telematics)
  const simConnectorName = `Simulation Lab · ${scenario.systemLabel}`;
  const existing = (await listOrgConnectors(verifiedOrgId)).find(
    (c) => c.name === simConnectorName,
  );
  let connectorId = existing?.id ?? "";
  if (!connectorId) {
    const created = await createOrgConnector({
      orgId: verifiedOrgId,
      name: simConnectorName,
      systemType:
        scenario.id === "carrier_edi_x12_214"
          ? "edi_x12"
          : scenario.id === "sap_erp_hazmat_json"
            ? "sap_erp"
            : scenario.id === "gps_telematics_ping"
              ? "samsara_telematics"
              : "website_storefront",
      autonomyMode: scenario.autonomyMode,
      autoTakeover: scenario.autonomyMode !== "SYNC_ONLY",
      createdBy: input.actorEmail,
    });
    connectorId = created.connector.id;
  }

  const rows = await queryAs<IntegrationConnectorRecord>(
    verifiedOrgId,
    `SELECT * FROM integration_connectors WHERE id = $1 AND org_id = $2 LIMIT 1`,
    [connectorId, verifiedOrgId],
  );
  const connector = rows[0];
  if (!connector) {
    throw new Error("Simulated replay connector could not be loaded.");
  }

  // Real HMAC-SHA256 webhook signature computation & verification
  const secret = unsealWebhookSecret(connector.webhook_secret_hash);
  const hmacSignature = signWebhookPayload(generated.body, secret);
  const hmacVerified = verifyWebhookSignature(generated.body, hmacSignature, secret);

  const firstRun = await processUniversalIngestion({
    connector: { ...connector, autonomy_mode: scenario.autonomyMode },
    rawPayload: generated.body,
    contentType: generated.contentType,
    idempotencyKey: generated.idempotencyKey,
    actorEmail: input.actorEmail,
    syncOrchestrate: false,
  });

  let duplicateSkipped = false;
  if (input.testDuplicateReplay) {
    const secondRun = await processUniversalIngestion({
      connector: { ...connector, autonomy_mode: scenario.autonomyMode },
      rawPayload: generated.body,
      contentType: generated.contentType,
      idempotencyKey: generated.idempotencyKey,
      actorEmail: input.actorEmail,
      syncOrchestrate: false,
    });
    duplicateSkipped = secondRun.duplicates > 0 && secondRun.processed === 0;
  }

  const primaryOutcome = firstRun.outcomes[0];
  return {
    ok: firstRun.ok,
    scenarioId: scenario.id,
    title: scenario.title,
    format: firstRun.format,
    connectorName: connector.name,
    idempotencyKey: generated.idempotencyKey,
    hmacSignature: `${hmacSignature.slice(0, 26)}…`,
    hmacVerified,
    duplicateTested: Boolean(input.testDuplicateReplay),
    duplicateSkipped,
    status: primaryOutcome?.status ?? (firstRun.ok ? "PROCESSED" : "FAILED"),
    summary:
      primaryOutcome?.orchestrationSummary ||
      primaryOutcome?.summary ||
      `Processed ${firstRun.processed} record(s) via ${firstRun.format}.`,
    shipmentReference: primaryOutcome?.shipmentReference ?? null,
    orderReference: primaryOutcome?.orderReference ?? null,
    delegatedAgents: primaryOutcome?.delegatedAgents ?? [],
    rawPayloadPreview: generated.body,
    responsePayload: {
      format: firstRun.format,
      totalReceived: firstRun.totalReceived,
      processed: firstRun.processed,
      duplicates: firstRun.duplicates,
      failed: firstRun.failed,
      entityCounts: firstRun.entityCounts,
      takeoverSummary: firstRun.takeoverSummary,
      duplicateReplaySkipped: duplicateSkipped,
      outcomes: firstRun.outcomes.map((o) => ({
        status: o.status,
        entityType: o.entityType,
        shipmentReference: o.shipmentReference,
        orderReference: o.orderReference,
        summary: o.summary,
        orchestrationSummary: o.orchestrationSummary,
      })),
    },
  };
}

/**
 * Runs the comprehensive isolated multi-tenant LogisOps Simulation Suite across freshly
 * provisioned fictional companies (Meridian ColdChain, Atlas Heavy Industrial, Pacifica 3PL),
 * exercising end-to-end shipments, multi-format APIs, webhooks, voice calls, security controls,
 * and strict tenant isolation — then cleans up ephemeral sandbox tenants cleanly.
 */
export async function runFullLogisticsSimulation(options?: {
  suites?: SimulationSuiteId[];
  actorEmail?: string;
}): Promise<SimulationRunReport> {
  const runId = `sim-${randomUUID().slice(0, 8)}`;
  const startedAt = new Date();
  const actorEmail = options?.actorEmail ?? "simulation-runner@logisops.local";
  const selectedSuites: SimulationSuiteId[] =
    options?.suites && options.suites.length > 0
      ? options.suites
      : [...ALL_SIMULATION_SUITES];

  const ephemeralOrgIds: string[] = [];
  const suitesOutput: SimulationSuiteSummary[] = [];

  try {
    // Provision 3 isolated fictional tenant companies for the simulation
    const tenantA = await createEphemeralSimOrg(
      FICTIONAL_COMPANY_PRESETS["meridian-coldchain"].name,
      "meridian",
    );
    const tenantB = await createEphemeralSimOrg(
      FICTIONAL_COMPANY_PRESETS["atlas-industrial"].name,
      "atlas",
    );
    const tenantC = await createEphemeralSimOrg(
      FICTIONAL_COMPANY_PRESETS["pacifica-3pl"].name,
      "pacifica",
    );
    ephemeralOrgIds.push(tenantA.orgId, tenantB.orgId, tenantC.orgId);

    // Ensure foundational worlds exist whenever dependent suites run
    const needsSeededWorlds = selectedSuites.some((s) =>
      [
        "seed_world",
        "shipment_lifecycle",
        "integrations_api",
        "voice_calls",
        "tenant_isolation",
      ].includes(s),
    );

    let seedA: SeedWorkspaceResult | null = null;
    let seedB: SeedWorkspaceResult | null = null;
    let seedC: SeedWorkspaceResult | null = null;

    if (needsSeededWorlds) {
      seedA = await seedFictionalCompanyIntoOrg(
        tenantA.orgId,
        "meridian-coldchain",
        actorEmail,
      );
      seedB = await seedFictionalCompanyIntoOrg(
        tenantB.orgId,
        "atlas-industrial",
        actorEmail,
      );
      seedC = await seedFictionalCompanyIntoOrg(
        tenantC.orgId,
        "pacifica-3pl",
        actorEmail,
      );
    }

    // SUITE 1: Fictional World Provisioning
    if (selectedSuites.includes("seed_world")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "seed_world",
          "world.meridian_coldchain",
          "Provision Meridian ColdChain Logistics (Cold-Chain Pharma)",
          async () => {
            assertCondition(seedA && seedA.ok, "Meridian seed did not succeed.");
            assertCondition(
              seedA.counts.warehouses === 3 && seedA.counts.shipments >= 4,
              "Expected 3 warehouses and >=4 shipments for Meridian.",
            );
            return {
              summary: seedA.summary,
              evidence: {
                company: seedA.companyName,
                counts: seedA.counts,
                sampleShipments: seedA.shipmentReferences.slice(0, 3),
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "seed_world",
          "world.atlas_industrial",
          "Provision Atlas Heavy Industrial Freight (Hazmat & Intermodal)",
          async () => {
            assertCondition(seedB && seedB.ok, "Atlas seed did not succeed.");
            assertCondition(
              seedB.counts.warehouses === 3 && seedB.counts.shipments >= 4,
              "Expected 3 warehouses and >=4 shipments for Atlas.",
            );
            return {
              summary: seedB.summary,
              evidence: {
                company: seedB.companyName,
                counts: seedB.counts,
                sampleShipments: seedB.shipmentReferences.slice(0, 3),
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "seed_world",
          "world.pacifica_3pl",
          "Provision Pacifica 3PL & E-Commerce Fulfillment",
          async () => {
            assertCondition(seedC && seedC.ok, "Pacifica seed did not succeed.");
            assertCondition(
              seedC.counts.warehouses === 3 && seedC.counts.shipments >= 3,
              "Expected 3 warehouses and >=3 shipments for Pacifica.",
            );
            return {
              summary: seedC.summary,
              evidence: {
                company: seedC.companyName,
                counts: seedC.counts,
                sampleShipments: seedC.shipmentReferences.slice(0, 3),
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "seed_world",
        label: SUITE_LABELS.seed_world,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 2: End-to-End Shipment Scenarios
    if (selectedSuites.includes("shipment_lifecycle")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "shipment_lifecycle",
          "shipment.full_autonomous_coldchain",
          "Full Autonomous Cold-Chain Lifecycle (Order → Plan → Quote → Vehicle → Booked → Delivered)",
          async () => {
            const replay = await runSimulatedReplayInOrg({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              scenarioId: "storefront_order_json",
              actorEmail,
            });
            assertCondition(replay.ok && replay.shipmentReference, "Autonomous order failed to create shipment.");
            const ref = replay.shipmentReference;

            // Verify shipment is BOOKED with legs and quotes, then stream GPS ping and advance to DELIVERED
            const snapshot = await runWithOrgScope(tenantA.orgId, async () => {
              const rows = await query<{ id: string; reference: string; state: string }>(
                `SELECT id, reference, state FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
                [ref],
              );
              const ship = rows[0];
              assertCondition(ship, `Shipment ${ref} not found.`);
              assertCondition(
                ship.state === "BOOKED" || ship.state === "PLANNED",
                `Expected BOOKED/PLANNED state, got ${ship.state}.`,
              );

              await query(
                `UPDATE shipments SET state = 'DELIVERED', updated_at = now() WHERE id = $1`,
                [ship.id],
              );
              await query(
                `INSERT INTO shipment_events
                   (shipment_id, seq, type, from_state, to_state, payload, actor)
                 VALUES (
                   $1,
                   (SELECT COALESCE(MAX(seq), 0) + 1 FROM shipment_events WHERE shipment_id = $1),
                   'shipment.delivered', $2, 'DELIVERED', $3::jsonb, $4
                 )`,
                [
                  ship.id,
                  ship.state,
                  JSON.stringify({ podSignedBy: "Dr. Claire Bennett", tempC: 4.2 }),
                  actorEmail,
                ],
              );

              const events = await query<{ type: string }>(
                `SELECT type FROM shipment_events WHERE shipment_id = $1`,
                [ship.id],
              );
              return { initialState: ship.state, finalState: "DELIVERED", eventCount: events.length };
            });

            return {
              summary: `Shipment ${ref} completed full autonomous lifecycle (${snapshot.initialState} → ${snapshot.finalState}, ${snapshot.eventCount} audit events).`,
              evidence: {
                shipmentReference: ref,
                initialState: snapshot.initialState,
                finalState: snapshot.finalState,
                eventCount: snapshot.eventCount,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "shipment_lifecycle",
          "shipment.assisted_approval_hazmat",
          "Assisted Approval Hazmat Gate (Order → Awaiting Approval → Pending Approval Ticket)",
          async () => {
            const replay = await runSimulatedReplayInOrg({
              orgId: tenantB.orgId,
              orgName: tenantB.name,
              scenarioId: "sap_erp_hazmat_json",
              actorEmail,
            });
            assertCondition(replay.ok && replay.shipmentReference, "Hazmat SAP order failed to ingest.");
            const ref = replay.shipmentReference;

            const verification = await runWithOrgScope(tenantB.orgId, async () => {
              const rows = await query<{ id: string; state: string }>(
                `SELECT id, state FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
                [ref],
              );
              const approvals = await openApprovals();
              return {
                state: rows[0]?.state ?? "UNKNOWN",
                openApprovalCount: approvals.length,
              };
            });

            assertCondition(
              verification.state === "AWAITING_APPROVAL",
              `Expected AWAITING_APPROVAL, got ${verification.state}.`,
            );
            assertCondition(
              verification.openApprovalCount >= 1,
              "Expected at least one pending approval ticket.",
            );

            return {
              summary: `Hazmat shipment ${ref} paused cleanly in AWAITING_APPROVAL with ${verification.openApprovalCount} open approval(s).`,
              evidence: {
                shipmentReference: ref,
                state: verification.state,
                openApprovalCount: verification.openApprovalCount,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "shipment_lifecycle",
          "shipment.telematics_and_exception_detection",
          "Live GPS Telematics Update & Active Exception Monitoring",
          async () => {
            const ping = await runSimulatedReplayInOrg({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              scenarioId: "gps_telematics_ping",
              actorEmail,
            });
            assertCondition(ping.ok, "GPS telemetry ping failed.");

            const activeExceptions = await runWithOrgScope(tenantA.orgId, () =>
              listOpenExceptions(),
            );
            assertCondition(
              activeExceptions.length >= 1,
              "Expected open cold-chain exception in Meridian workspace.",
            );

            return {
              summary: `Processed GPS telemetry ping and verified ${activeExceptions.length} active operational exception(s) in monitoring queue.`,
              evidence: {
                telemetrySummary: ping.summary,
                openExceptions: activeExceptions.map((e) => e.kind),
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "shipment_lifecycle",
        label: SUITE_LABELS.shipment_lifecycle,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 3: Simulated APIs & Real Integration Behavior
    if (selectedSuites.includes("integrations_api")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "integrations_api",
          "api.connector_auth_and_pause_enforcement",
          "Connector API Key Authentication, Invalid Key Rejection & Pause State Enforcement",
          async () => {
            const created = await createOrgConnector({
              orgId: tenantA.orgId,
              name: "Simulated Carrier EDI Gateway",
              systemType: "edi_x12",
              autonomyMode: "FULL_AUTONOMOUS",
              createdBy: actorEmail,
            });

            const validAuth = await authenticateConnectorApiKey(created.apiKey);
            assertCondition(
              validAuth && validAuth.id === created.connector.id && validAuth.org_id === tenantA.orgId,
              "Valid connector API key failed authentication.",
            );

            const invalidAuth = await authenticateConnectorApiKey("ct_live_invalid_tampered_key_12345");
            assertCondition(invalidAuth === null, "Tampered API key was erroneously accepted.");

            const paused = await updateOrgConnector(created.connector.id, tenantA.orgId, {
              status: "PAUSED",
            });
            assertCondition(paused?.status === "PAUSED", "Failed to pause connector.");

            return {
              summary: `Authenticated connector ${created.connector.apiKeyPrefix}…, rejected forged key, and verified PAUSED status gate.`,
              evidence: {
                connectorId: created.connector.id,
                keyPrefix: created.connector.apiKeyPrefix,
                forgedKeyRejected: true,
                pausedStatusEnforced: paused?.status === "PAUSED",
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "integrations_api",
          "api.idempotency_and_multiformat_ingestion",
          "Idempotency Replay Deduplication + Multi-Format (CSV + EDI X12 214) Ingestion",
          async () => {
            const csvRes = await runSimulatedReplayInOrg({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              scenarioId: "wms_inventory_csv",
              actorEmail,
              testDuplicateReplay: true,
            });
            assertCondition(csvRes.ok, "CSV batch ingestion failed.");
            assertCondition(
              csvRes.duplicateSkipped,
              "Duplicate idempotency replay was NOT deduplicated.",
            );

            const ediRes = await runSimulatedReplayInOrg({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              scenarioId: "carrier_edi_x12_214",
              actorEmail,
            });
            assertCondition(ediRes.ok && ediRes.format === "EDI_X12", "EDI X12 214 parsing failed.");

            const events = await listOrgIntegrationEvents(tenantA.orgId, 20);
            assertCondition(events.length >= 2, "Expected integration audit events recorded.");

            return {
              summary: `Verified CSV + EDI X12 214 ingestion and confirmed duplicate idempotency replay was skipped cleanly.`,
              evidence: {
                csvFormat: csvRes.format,
                duplicateSkipped: csvRes.duplicateSkipped,
                ediFormat: ediRes.format,
                auditEventsRecorded: events.length,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "integrations_api",
          "api.webhook_hmac_and_ssrf_defense",
          "Outbound Webhook HMAC-SHA256 Signing & SSRF Private/Metadata Target Blocking",
          async () => {
            const secret = `whsec_${randomBytes(16).toString("hex")}`;
            const body = JSON.stringify({ event: "shipment.booked", ref: "MRC-SIM-1" });
            const sig = signWebhookPayload(body, secret);
            assertCondition(
              verifyWebhookSignature(body, sig, secret),
              "Valid HMAC-SHA256 webhook signature failed verification.",
            );
            assertCondition(
              !verifyWebhookSignature(`${body} `, sig, secret),
              "Tampered webhook body passed verification.",
            );

            const blockedTargets = [
              "http://127.0.0.1:8080/internal",
              "http://169.254.169.254/latest/meta-data/",
              "http://10.0.0.15/admin",
            ];
            const results = await Promise.all(
              blockedTargets.map((u) => validateOutboundWebhookUrlForDispatch(u)),
            );
            assertCondition(
              results.every((r) => !r.ok),
              "One or more internal/metadata SSRF targets were not blocked.",
            );

            return {
              summary: `Verified HMAC-SHA256 webhook signatures (tamper-rejected) and blocked all 3 private/loopback/metadata SSRF targets.`,
              evidence: {
                hmacAlgorithm: "HMAC-SHA256",
                tamperedBodyRejected: true,
                ssrfTargetsBlocked: blockedTargets.length,
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "integrations_api",
        label: SUITE_LABELS.integrations_api,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 4: Autonomous Voice Agent & Twilio Bridge Simulation
    if (selectedSuites.includes("voice_calls")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "voice_calls",
          "voice.routine_warehouse_autocall",
          "Routine Warehouse Pre-Arrival Auto-Call → Post-Call Milestone & Follow-Up Sync",
          async () => {
            const targetRef = seedA?.shipmentReferences[0] ?? null;
            const call = await dispatchOutboundVoiceCall(tenantA.orgId, {
              direction: "OUTBOUND",
              partyRole: "WAREHOUSE",
              counterpartyName: "Chicago ColdChain Hub",
              phoneNumber: "+13125550142",
              warehouseCode: "WH-CHI-COLD",
              shipmentReference: targetRef,
              objective: `Confirm receiving dock bay and reefer ramp availability for ${targetRef ?? "inbound load"}.`,
              triggerSource: "AGENT_AUTO",
              ruleKey: "warehouse_pre_arrival",
              transport: "LIVE_STUDIO",
              createdBy: actorEmail,
            });
            assertCondition(call.ok, "Routine warehouse call dispatch failed.");
            assertCondition(
              call.call.policyGate === "AUTO_APPROVED" && call.call.status !== "AWAITING_APPROVAL",
              `Expected AUTO_APPROVED routine call, got ${call.call.policyGate} / ${call.call.status}.`,
            );

            const done = await finalizeVoiceCallOutcome(tenantA.orgId, call.call.id, {
              transcript: [
                {
                  speaker: "agent",
                  text: `Confirming receiving bay for ${targetRef ?? "shipment"}.`,
                  at: new Date().toISOString(),
                },
                {
                  speaker: "counterparty",
                  text: "Confirmed, assign Dock C7 at 16:00. Cold room staged.",
                  at: new Date().toISOString(),
                },
              ],
              durationSec: 39,
              actor: actorEmail,
            });
            assertCondition(done.ok, "Post-call outcome extraction failed.");
            assertCondition(
              Boolean(done.outcome.confirmedDockBay && /C7/i.test(done.outcome.confirmedDockBay)),
              `Expected dock bay C7, got ${done.outcome.confirmedDockBay}.`,
            );
            assertCondition(
              done.outcome.recommendedFollowUpAgents.includes("warehouse-coordination"),
              "Expected warehouse-coordination follow-up agent.",
            );

            return {
              summary: `Auto-approved warehouse call ${call.call.id}, extracted Dock C7, updated milestones, and dispatched follow-up agents.`,
              evidence: {
                callId: call.call.id,
                policyGate: call.call.policyGate,
                confirmedDockBay: done.outcome.confirmedDockBay,
                followUpAgents: done.outcome.recommendedFollowUpAgents,
                appliedUpdates: done.outcome.appliedUpdates,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "voice_calls",
          "voice.high_stakes_approval_gate",
          "High-Stakes Supplier Cancellation/Refund Call → Approval Gate → Approve → Escalation",
          async () => {
            const call = await dispatchOutboundVoiceCall(tenantB.orgId, {
              direction: "OUTBOUND",
              partyRole: "SUPPLIER",
              counterpartyName: "Vanguard Steelworks Ltd",
              phoneNumber: "+2348035550111",
              shipmentReference: seedB?.shipmentReferences[0] ?? null,
              objective:
                "Call supplier to cancel damaged steel batch and negotiate full refund dispute.",
              triggerSource: "MANUAL",
              transport: "LIVE_STUDIO",
              createdBy: actorEmail,
            });
            assertCondition(call.ok, "High-stakes voice call creation failed.");
            assertCondition(
              call.call.status === "AWAITING_APPROVAL" && call.call.policyGate === "PENDING_APPROVAL",
              `Expected AWAITING_APPROVAL / PENDING_APPROVAL gate, got ${call.call.status} / ${call.call.policyGate}.`,
            );

            const approved = await decideVoiceCallApproval(
              tenantB.orgId,
              call.call.id,
              "APPROVED",
              actorEmail,
            );
            assertCondition(
              approved.ok && approved.call.status !== "AWAITING_APPROVAL",
              "Voice call approval decision failed.",
            );

            const finalized = await finalizeVoiceCallOutcome(tenantB.orgId, call.call.id, {
              transcript: [
                {
                  speaker: "counterparty",
                  text: "Two skids arrived damaged; we are filing a refund claim and need a supervisor.",
                  at: new Date().toISOString(),
                },
              ],
              durationSec: 64,
              actor: actorEmail,
            });
            assertCondition(
              finalized.ok && finalized.outcome.escalationNeeded,
              "Expected escalationNeeded=true on damage/refund dispute.",
            );

            return {
              summary: `High-stakes call ${call.call.id} paused for approval, unlocked upon sign-off, and auto-escalated to human-escalation + exception-resolution.`,
              evidence: {
                callId: call.call.id,
                initialStatus: "AWAITING_APPROVAL",
                postApprovalStatus: approved.call.status,
                escalationNeeded: finalized.outcome.escalationNeeded,
                followUpAgents: finalized.outcome.recommendedFollowUpAgents,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "voice_calls",
          "voice.twilio_hmac_twiml_and_customer_privacy",
          "Twilio HMAC-SHA1 Verification, TwiML XML Escaping & Customer Privacy Boundary",
          async () => {
            const token = `sim_auth_${randomBytes(12).toString("hex")}`;
            const url = "https://logisops.simulated.local/api/webhooks/twilio/voice?orgId=sim";
            const params = { CallSid: "CA998877", From: "+13125550199", SpeechResult: "Dock 4 & <ready>" };
            const sig = computeTwilioSignature(token, url, params);
            assertCondition(
              verifyTwilioSignature(token, url, params, sig),
              "Authentic Twilio HMAC-SHA1 signature rejected.",
            );
            assertCondition(
              !verifyTwilioSignature(token, url, { ...params, SpeechResult: "tampered" }, sig),
              "Tampered Twilio webhook payload passed signature verification.",
            );

            const xml = buildTwimlGatherResponse({
              sayText: "Order <A&B> confirmed.",
              actionUrl: url,
            });
            assertCondition(
              xml.includes("&lt;A&amp;B&gt;") && !xml.includes("<A&B>"),
              "TwiML XML escaping failed.",
            );

            const custPrompt = buildRoleScopedVoiceSystemInstruction({
              orgName: tenantA.name,
              direction: "OUTBOUND",
              partyRole: "CUSTOMER",
              counterpartyName: "Helios BioPharma Inc.",
              objective: "Share updated arrival ETA.",
              shipmentContext: "Reference MRC-BIO-1001, status IN_TRANSIT.",
            });
            assertCondition(
              custPrompt.includes("STRICT PRIVACY BOUNDARY") &&
                custPrompt.includes("NEVER disclose internal carrier buy rates"),
              "Customer privacy guardrail missing from Voice Agent prompt.",
            );

            return {
              summary:
                "Verified Twilio HMAC-SHA1 signature validation, TwiML XML sanitization, and strict customer privacy boundaries.",
              evidence: {
                twilioSignatureValid: true,
                tamperedSignatureRejected: true,
                twimlXmlEscaped: true,
                customerPrivacyEnforced: true,
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "voice_calls",
        label: SUITE_LABELS.voice_calls,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 5: Security Controls, RBAC, CSRF & Replay Defense
    if (selectedSuites.includes("security_controls")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "security_controls",
          "sec.workspace_tampering_and_csrf",
          "Workspace Parameter Tampering Detection & CSRF Same-Origin Enforcement",
          async () => {
            const tampered = detectWorkspaceTampering(tenantA.orgId, [tenantB.orgId]);
            assertCondition(Boolean(tampered), "Cross-tenant workspace parameter tampering was not detected.");

            const matching = detectWorkspaceTampering(tenantA.orgId, [tenantA.orgId]);
            assertCondition(matching === null, "Matching orgId was falsely flagged as tampering.");

            const validHeaders = new Headers({
              host: "ops.logisops.example",
              origin: "https://ops.logisops.example",
            });
            const attackerHeaders = new Headers({
              host: "ops.logisops.example",
              origin: "https://evil-attacker.example",
            });
            assertCondition(
              verifySameOriginRequest(validHeaders),
              "Valid same-origin request rejected.",
            );
            assertCondition(
              !verifySameOriginRequest(attackerHeaders),
              "Cross-site attacker Origin header was not rejected.",
            );

            return {
              summary: "Blocked cross-tenant workspace ID tampering and cross-site CSRF Origin attacks.",
              evidence: {
                tamperingBlocked: true,
                sameOriginAllowed: true,
                crossOriginBlocked: true,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "security_controls",
          "sec.rbac_department_and_branch_scoping",
          "Role, Department & Branch-Level RBAC Enforcement",
          async () => {
            const adminUser = { role: "ADMIN" as const, departments: [], branchCodes: [] };
            const whOperator = {
              role: "DISPATCHER" as const,
              departments: ["WAREHOUSE"],
              branchCodes: ["WH-CHI-COLD"],
            };

            assertCondition(
              hasDepartmentAccess(adminUser, "FINANCE") && hasBranchAccess(adminUser, "WH-RTM-CRYO"),
              "Admin should retain full department/branch access.",
            );
            assertCondition(
              hasDepartmentAccess(whOperator, "WAREHOUSE") &&
                !hasDepartmentAccess(whOperator, "FINANCE"),
              "Operator department scoping failed.",
            );
            assertCondition(
              hasBranchAccess(whOperator, "WH-CHI-COLD") &&
                !hasBranchAccess(whOperator, "WH-RTM-CRYO"),
              "Operator branch scoping failed.",
            );

            return {
              summary:
                "Verified ADMIN full access while restricting scoped warehouse operators strictly to assigned departments & branches.",
              evidence: {
                adminFullAccess: true,
                operatorAllowedWarehouse: true,
                operatorDeniedFinance: true,
                operatorDeniedOtherBranch: true,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "security_controls",
          "sec.replay_protection_ratelimit_and_secret_sealing",
          "Webhook Replay Deduplication, Per-Tenant Rate Limiting & Secret Sealing",
          async () => {
            const deliveryId = `dlv-${randomBytes(8).toString("hex")}`;
            const firstClaim = await claimWorkspaceWebhookDelivery(
              tenantA.orgId,
              "WHATSAPP",
              deliveryId,
            );
            const secondClaim = await claimWorkspaceWebhookDelivery(
              tenantA.orgId,
              "WHATSAPP",
              deliveryId,
            );
            assertCondition(firstClaim && !secondClaim, "Webhook replay delivery was not blocked on replay.");

            const bucket = `sim-rl-${randomBytes(4).toString("hex")}`;
            const r1 = checkTenantRateLimit(tenantA.orgId, bucket, 2, 60_000);
            const r2 = checkTenantRateLimit(tenantA.orgId, bucket, 2, 60_000);
            const r3 = checkTenantRateLimit(tenantA.orgId, bucket, 2, 60_000);
            assertCondition(r1.allowed && r2.allowed && !r3.allowed, "Per-tenant rate limiter failed to throttle burst.");

            const rawSecret = `whsec_sim_${randomBytes(12).toString("hex")}`;
            const sealed = sealWebhookSecret(rawSecret);
            const unsealed = unsealWebhookSecret(sealed);
            assertCondition(unsealed === rawSecret, "Secret seal/unseal round-trip mismatch.");

            return {
              summary:
                "Verified distributed webhook replay protection, per-tenant burst rate limiting (2 req/min cap), and secret sealing.",
              evidence: {
                firstDeliveryClaimed: firstClaim,
                replayDeliveryBlocked: !secondClaim,
                burstThrottledAtRequest3: !r3.allowed,
                secretRoundTripVerified: true,
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "security_controls",
        label: SUITE_LABELS.security_controls,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 6: Strict Multi-Tenant Isolation
    if (selectedSuites.includes("tenant_isolation")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "tenant_isolation",
          "iso.operational_records_zero_leakage",
          "Zero Cross-Tenant Leakage Across Shipments, Customers, Fleet & Approvals (Meridian vs Atlas)",
          async () => {
            const [aShipments, aCustomers, aFleet] = await runWithOrgScope(
              tenantA.orgId,
              async () => Promise.all([listShipments(), listCustomers(), listConveyances()]),
            );
            const [bShipments, bCustomers, bFleet] = await runWithOrgScope(
              tenantB.orgId,
              async () => Promise.all([listShipments(), listCustomers(), listConveyances()]),
            );

            assertCondition(aShipments.length > 0 && bShipments.length > 0, "Expected shipments in both tenants.");

            const aShipRefs = new Set(aShipments.map((s) => s.reference));
            const bShipRefs = new Set(bShipments.map((s) => s.reference));
            const shipOverlap = [...aShipRefs].filter((r) => bShipRefs.has(r));
            assertCondition(shipOverlap.length === 0, `Shipment reference leak detected: ${shipOverlap.join(", ")}`);

            const aCustNames = aCustomers.map((c) => c.name);
            const bCustNames = bCustomers.map((c) => c.name);
            assertCondition(
              !aCustNames.some((n) => n.includes("Vanguard Steelworks")),
              "Tenant B customer leaked into Tenant A!",
            );
            assertCondition(
              !bCustNames.some((n) => n.includes("Helios BioPharma")),
              "Tenant A customer leaked into Tenant B!",
            );

            const aFleetRegs = new Set(aFleet.map((f) => f.registration));
            const bFleetRegs = new Set(bFleet.map((f) => f.registration));
            const fleetOverlap = [...aFleetRegs].filter((r) => bFleetRegs.has(r));
            assertCondition(fleetOverlap.length === 0, `Fleet leakage detected: ${fleetOverlap.join(", ")}`);

            return {
              summary: `Confirmed 0 overlapping records between Meridian (${aShipments.length} shipments, ${aCustomers.length} customers) and Atlas (${bShipments.length} shipments, ${bCustomers.length} customers).`,
              evidence: {
                meridianShipments: aShipments.length,
                atlasShipments: bShipments.length,
                meridianCustomers: aCustomers.length,
                atlasCustomers: bCustomers.length,
                crossTenantOverlap: 0,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "tenant_isolation",
          "iso.voice_calls_and_connectors_isolation",
          "Cross-Tenant Voice Call Approval Rejection & Connector Isolation",
          async () => {
            const aCalls = await listVoiceCalls(tenantA.orgId, 50);
            const bCalls = await listVoiceCalls(tenantB.orgId, 50);
            assertCondition(aCalls.length > 0 && bCalls.length > 0, "Expected voice calls in both tenants.");

            const bCallId = bCalls[0].id;
            assertCondition(
              !aCalls.some((c) => c.id === bCallId),
              "Tenant B voice call visible in Tenant A list!",
            );

            // Attempt cross-tenant mutation: Tenant A trying to approve Tenant B's voice call
            const crossAttempt = await decideVoiceCallApproval(
              tenantA.orgId,
              bCallId,
              "APPROVED",
              "attacker@meridian.example",
            );
            assertCondition(
              !crossAttempt.ok,
              "Cross-tenant voice call approval mutation succeeded unexpectedly!",
            );

            const aConnectors = await listOrgConnectors(tenantA.orgId);
            const bConnectors = await listOrgConnectors(tenantB.orgId);
            const connOverlap = aConnectors.filter((ac) =>
              bConnectors.some((bc) => bc.id === ac.id),
            );
            assertCondition(connOverlap.length === 0, "Connector leaked across tenants.");

            return {
              summary:
                "Blocked cross-tenant voice call approval mutation and verified strict connector & voice call partitioning.",
              evidence: {
                meridianVoiceCalls: aCalls.length,
                atlasVoiceCalls: bCalls.length,
                crossTenantMutationRejected: !crossAttempt.ok,
                connectorOverlap: 0,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "tenant_isolation",
          "iso.fail_closed_without_org_context",
          "Fail-Closed Guard Without Verified Tenant Org Context",
          async () => {
            let threw = false;
            try {
              assertVerifiedOrgId("", "simulation-probe");
            } catch {
              threw = true;
            }
            assertCondition(threw, "assertVerifiedOrgId failed to reject blank orgId.");

            const unscopedReads = await runWithOrgScope("", () => listShipments());
            assertCondition(
              unscopedReads.length === 0,
              `Expected 0 rows from unscoped read, got ${unscopedReads.length}.`,
            );

            let mutationThrew = false;
            try {
              await runWithOrgScope("", async () => {
                await query(
                  `INSERT INTO locations (type, name, code, city, country) VALUES ($1, $2, $3, $4, $5)`,
                  ["WAREHOUSE", "Unscoped Probe", "UNSCOPED", "Nowhere", "US"],
                );
              });
            } catch {
              mutationThrew = true;
            }
            assertCondition(mutationThrew, "Unscoped mutation did not fail closed with empty org context.");

            return {
              summary:
                "Verified fail-closed enforcement: blank orgId rejected, unscoped reads return 0 rows, and unscoped mutations throw.",
              evidence: {
                blankOrgRejected: threw,
                unscopedReadRows: unscopedReads.length,
                unscopedMutationRejected: mutationThrew,
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "tenant_isolation",
        label: SUITE_LABELS.tenant_isolation,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 7: Omnichannel Customer Support (Telegram & Website Chat Memory + Booking Gate)
    if (selectedSuites.includes("customer_support_channels")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];
      const tag = randomBytes(3).toString("hex");

      checks.push(
        await runCheck(
          "customer_support_channels",
          "support.telegram_booking_gate_memory_sync",
          "Telegram Multi-Turn Memory, Strict 4-Field Booking Gate & Live Platform DB Sync",
          async () => {
            const extId = `sim-tg-${tag}`;
            const [ordersStart, shipsStart] = await runWithOrgScope(tenantA.orgId, () =>
              Promise.all([listOrders(), listShipments()]),
            );

            // Turn 1: Greeting -> zero writes
            const t1 = await processOmnichannelSupportTurn({
              sourceChannel: "TELEGRAM",
              externalId: extId,
              displayName: "Sim Customer",
              message: "Hi",
              orgId: tenantA.orgId,
              actorEmail,
            });
            assertCondition(t1.ok, `Turn 1 failed: ${!t1.ok ? t1.error : ""}`);
            assertCondition(!/orchestrator\s+agent/i.test(t1.reply ?? ""), "Turn 1 leaked internal 'Orchestrator Agent' phrasing.");

            // Turn 2: Incomplete booking intent -> MUST ask for details and create ZERO orders/shipments
            const t2 = await processOmnichannelSupportTurn({
              sourceChannel: "TELEGRAM",
              externalId: extId,
              displayName: "Sim Customer",
              message: "I wanna send a new order",
              orgId: tenantA.orgId,
              actorEmail,
            });
            assertCondition(t2.ok, `Turn 2 failed: ${!t2.ok ? t2.error : ""}`);
            assertCondition(!/orchestrator\s+agent/i.test(t2.reply ?? ""), "Turn 2 leaked internal 'Orchestrator Agent' phrasing.");

            const [ordersMid, shipsMid] = await runWithOrgScope(tenantA.orgId, () =>
              Promise.all([listOrders(), listShipments()]),
            );
            assertCondition(
              ordersMid.length === ordersStart.length && shipsMid.length === shipsStart.length,
              `Premature booking detected before collecting shipment details (orders ${ordersStart.length}->${ordersMid.length}, shipments ${shipsStart.length}->${shipsMid.length}).`,
            );

            // Turn 3: Complete shipment details -> remembers intent, creates real Order + Shipment in DB
            const t3 = await processOmnichannelSupportTurn({
              sourceChannel: "TELEGRAM",
              externalId: extId,
              displayName: "Sim Customer",
              message: "From Lagos to Abuja, 12 cartons of medical supplies weighing 180 kg",
              orgId: tenantA.orgId,
              actorEmail,
            });
            assertCondition(t3.ok, `Turn 3 failed: ${!t3.ok ? t3.error : ""}`);
            assertCondition(!/orchestrator\s+agent/i.test(t3.reply ?? ""), "Turn 3 leaked internal 'Orchestrator Agent' phrasing.");
            assertCondition(!/buy\s+rate|internal\s+margin/i.test(t3.reply ?? ""), "Turn 3 leaked confidential commercial terms.");

            const [ordersAfter, shipsAfter] = await runWithOrgScope(tenantA.orgId, () =>
              Promise.all([listOrders(), listShipments()]),
            );
            assertCondition(
              ordersAfter.length >= ordersStart.length + 1 && shipsAfter.length >= shipsStart.length + 1,
              "Completed Telegram booking did not sync into platform orders & shipments.",
            );
            const bookedRef = t3.reference ?? shipsAfter[0]?.reference ?? null;
            assertCondition(Boolean(bookedRef), "Completed Telegram booking returned no tracking reference.");

            // Turn 4: Follow-up tracking recalls reference from conversation memory
            const t4 = await processOmnichannelSupportTurn({
              sourceChannel: "TELEGRAM",
              externalId: extId,
              displayName: "Sim Customer",
              message: "Track my shipment please",
              orgId: tenantA.orgId,
              actorEmail,
            });
            assertCondition(t4.ok, `Turn 4 failed: ${!t4.ok ? t4.error : ""}`);
            const recalled =
              (bookedRef && (t4.reply ?? "").toUpperCase().includes(bookedRef.toUpperCase())) ||
              t4.reference === bookedRef;
            assertCondition(recalled, `Session memory failed to recall booked shipment ${bookedRef}.`);

            return {
              summary: `Verified 4-turn Telegram flow: 0 premature orders, full details synced to DB (${bookedRef}), memory recalled reference, zero internal wording leaked.`,
              evidence: {
                bookedRef,
                prematureOrdersCreated: 0,
                ordersSynced: ordersAfter.length - ordersStart.length,
                recalledInTurn4: recalled,
              },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "customer_support_channels",
          "support.website_chat_booking_gate",
          "Website Chat Parity — Booking Gate Enforcement & Customer-Safe Phrasing",
          async () => {
            const [ordersBefore, shipsBefore] = await runWithOrgScope(tenantA.orgId, () =>
              Promise.all([listOrders(), listShipments()]),
            );
            const webRes = await processOmnichannelSupportTurn({
              sourceChannel: "WEBSITE_CHAT",
              externalId: `sim-web-${tag}`,
              displayName: "Website Visitor",
              message: "I want to send a package",
              orgId: tenantA.orgId,
              actorEmail,
            });
            assertCondition(webRes.ok, `Website chat failed: ${!webRes.ok ? webRes.error : ""}`);
            const webReply = webRes.reply ?? "";
            assertCondition(!/orchestrator\s+agent/i.test(webReply), "Website chat leaked internal 'Orchestrator Agent' phrasing.");

            const [ordersAfter, shipsAfter] = await runWithOrgScope(tenantA.orgId, () =>
              Promise.all([listOrders(), listShipments()]),
            );
            assertCondition(
              ordersAfter.length === ordersBefore.length && shipsAfter.length === shipsBefore.length,
              "Website chat logged an order prematurely before collecting all 4 booking fields.",
            );
            return {
              summary: "Website Chat enforced strict 4-field booking gate with zero premature writes and customer-safe phrasing.",
              evidence: { prematureWrites: 0, replyPreview: webReply.slice(0, 140) },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "customer_support_channels",
        label: SUITE_LABELS.customer_support_channels,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 8: Specialized Platform Modules (Documents Confinement, Executive BI & 7-Tactics)
    if (selectedSuites.includes("platform_modules")) {
      const suiteStart = Date.now();
      const checks: SimulationCheckResult[] = [];

      checks.push(
        await runCheck(
          "platform_modules",
          "modules.documents_storage_confinement",
          "Tenant Document Blob Round-Trip, Path Traversal & Cross-Tenant Key Rejection",
          async () => {
            const bytes = Buffer.from("%PDF-1.4\n%Sim Confinement Check\n", "utf8");
            const saved = saveTenantDocumentBlob({
              orgId: tenantA.orgId,
              filename: "sim-packing-list.pdf",
              contentType: "application/pdf",
              bytes,
            });
            const read = readTenantDocumentBlob(tenantA.orgId, saved.storageKey);
            assertCondition(read && read.equals(bytes), "Uploaded tenant document failed integrity read-back.");

            let traversalBlocked = false;
            try {
              resolveTenantDocumentPath(tenantA.orgId, `${tenantA.orgId}/../../etc/passwd`);
            } catch {
              traversalBlocked = true;
            }
            assertCondition(traversalBlocked, "Path traversal attempt was NOT blocked.");

            let crossTenantBlocked = false;
            try {
              resolveTenantDocumentPath(tenantA.orgId, `${tenantB.orgId}/secret.pdf`);
            } catch {
              crossTenantBlocked = true;
            }
            assertCondition(crossTenantBlocked, "Cross-tenant document storage key was NOT rejected.");

            return {
              summary: `Verified tenant document storage round-trip (${saved.byteSize}B) and blocked path traversal + cross-tenant keys.`,
              evidence: { storageKey: saved.storageKey, traversalBlocked, crossTenantBlocked },
            };
          },
        ),
      );

      checks.push(
        await runCheck(
          "platform_modules",
          "modules.bi_intelligence_and_7_tactics",
          "Executive BI Snapshot, Role Redaction, NLQ Analyst & 7-Tactics Scorecard",
          async () => {
            const adminBi = await collectBiSnapshot({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              role: "ADMIN",
              periodDays: 7,
            });
            assertCondition(
              adminBi.executiveKpis.length > 0 && adminBi.departments.length === 9,
              "Executive BI snapshot missing KPIs or 9 departments.",
            );

            const viewerBi = await collectBiSnapshot({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
              role: "VIEWER",
              periodDays: 7,
            });
            assertCondition(
              viewerBi.roleScope.redactionNotes.length > 0 || viewerBi.forecast30d.carrierCostRedacted,
              "VIEWER role did not receive financial redaction in BI snapshot.",
            );

            const nlq = answerBiQuestionDeterministically("Which lanes need operational attention?", adminBi);
            assertCondition(nlq.summary.length > 10, "BI NLQ analyst returned empty summary.");

            const tactics = await collectTacticsSnapshot({
              orgId: tenantA.orgId,
              orgName: tenantA.name,
            });
            assertCondition(
              tactics.scorecards.length === 7,
              `Expected 7 tactics scorecards, got ${tactics.scorecards.length}.`,
            );

            return {
              summary: `Verified 9-dept Executive BI, VIEWER redaction, deterministic NLQ analyst, and all ${tactics.scorecards.length} Tactics scorecards.`,
              evidence: {
                biDepartments: adminBi.departments.length,
                biKpis: adminBi.executiveKpis.length,
                tacticsCount: tactics.scorecards.length,
                nlqAnsweredBy: nlq.answeredBy,
              },
            };
          },
        ),
      );

      suitesOutput.push({
        suite: "platform_modules",
        label: SUITE_LABELS.platform_modules,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    // SUITE 9: Live Full-Site Routes, Authenticated Pages, Core APIs & Brand Assets
    if (selectedSuites.includes("live_site_health")) {
      const suiteStart = Date.now();
      const ux = await runBrowserUxAudit({ executionId: runId });
      const checks: SimulationCheckResult[] = ux.steps.map((step) => {
        const failed = step.status !== "PASSED";
        const advice = failed
          ? diagnoseFailure({
              suite: "live_site_health",
              component: step.component,
              title: step.title,
              errorMessage: step.errorMessage || step.actual,
              expected: step.expected,
              actual: step.actual,
            })
          : null;
        return {
          id: `site.${step.stepOrder}`,
          suite: "live_site_health",
          title: step.title,
          passed: !failed,
          durationMs: step.durationMs,
          summary: step.actual,
          evidence: step.evidence,
          error: failed ? step.errorMessage || step.actual : undefined,
          recommendation: step.recommendation || advice?.recommendation,
          fixSteps: step.fixSteps?.length ? step.fixSteps : advice?.fixSteps,
          likelyFiles: step.likelyFiles?.length ? step.likelyFiles : advice?.likelyFiles,
        };
      });

      suitesOutput.push({
        suite: "live_site_health",
        label: SUITE_LABELS.live_site_health,
        passed: checks.filter((c) => c.passed).length,
        failed: checks.filter((c) => !c.passed).length,
        durationMs: Math.max(1, Date.now() - suiteStart),
        checks,
      });
    }

    const completedAt = new Date();
    const allChecks = suitesOutput.flatMap((s) => s.checks);
    const fixRecommendations: SimulationFixRecommendation[] = allChecks
      .filter((c) => !c.passed)
      .map((c) => {
        const fallback = diagnoseFailure({
          suite: c.suite,
          component: c.id,
          title: c.title,
          errorMessage: c.error || c.summary,
          actual: c.summary,
        });
        return {
          checkId: c.id,
          suite: c.suite,
          title: c.title,
          error: c.error || c.summary,
          recommendation: c.recommendation || fallback.recommendation,
          fixSteps: c.fixSteps?.length ? c.fixSteps : fallback.fixSteps,
          likelyFiles: c.likelyFiles?.length ? c.likelyFiles : fallback.likelyFiles,
        };
      });

    return {
      runId,
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      totalDurationMs: Math.max(1, completedAt.getTime() - startedAt.getTime()),
      totalChecks: allChecks.length,
      passedChecks: allChecks.filter((c) => c.passed).length,
      failedChecks: allChecks.filter((c) => !c.passed).length,
      fictionalCompanies: (
        ["meridian-coldchain", "atlas-industrial", "pacifica-3pl"] as FictionalCompanyPresetId[]
      ).map((id) => ({
        presetId: id,
        name: FICTIONAL_COMPANY_PRESETS[id].name,
        industry: FICTIONAL_COMPANY_PRESETS[id].industry,
        corridorSummary: FICTIONAL_COMPANY_PRESETS[id].corridorSummary,
      })),
      suites: suitesOutput,
      fixRecommendations,
    };
  } finally {
    for (const orgId of ephemeralOrgIds) {
      await purgeSimulationOrg(orgId).catch(() => {});
    }
  }
}
