import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { queryAs, runSchemaCompatDdl } from "@/lib/db";
import { sealWebhookSecret, unsealWebhookSecret } from "@/lib/integrations/security";
import { normalizeLiveVoice, type LiveVoiceName } from "@/lib/live-audio";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";
import { sanitizeSupportOutboundReply } from "@/lib/support/guardrails";
import type { CoreAgentId } from "@/lib/agents/catalog";

export type VoicePartyRole =
  | "WAREHOUSE"
  | "SUPPLIER"
  | "CUSTOMER"
  | "CARRIER"
  | "DRIVER";

export type VoiceCallDirection = "INBOUND" | "OUTBOUND";

export type VoiceCallStatus =
  | "QUEUED"
  | "AWAITING_APPROVAL"
  | "DIALING"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "FAILED"
  | "REJECTED";

export type VoicePolicyGate =
  | "AUTO_APPROVED"
  | "PENDING_APPROVAL"
  | "APPROVED"
  | "REJECTED";

export type VoiceTriggerSource =
  | "MANUAL"
  | "AGENT_AUTO"
  | "INBOUND_TWILIO"
  | "STUDIO";

export type VoiceTransport = "TWILIO_PSTN" | "LIVE_STUDIO";

export type VoiceAutonomyMode = "AUTO_CALL" | "REQUIRE_APPROVAL";

export interface VoiceTranscriptTurn {
  speaker: "agent" | "counterparty" | "system";
  text: string;
  at: string;
}

export interface VoiceCallOutcome {
  summary: string;
  confirmedStatus: string;
  confirmedDockBay: string | null;
  revisedEta: string | null;
  pickupReady: boolean | null;
  discrepancyFlag: boolean;
  escalationNeeded: boolean;
  escalationReason: string | null;
  recommendedFollowUpAgents: CoreAgentId[];
  appliedUpdates: string[];
}

export interface VoiceCallDTO {
  id: string;
  orgId: string;
  direction: VoiceCallDirection;
  partyRole: VoicePartyRole;
  counterpartyName: string;
  phoneNumber: string | null;
  shipmentId: string | null;
  shipmentReference: string | null;
  warehouseCode: string | null;
  objective: string;
  triggerSource: VoiceTriggerSource;
  ruleKey: string | null;
  policyGate: VoicePolicyGate;
  policyReason: string | null;
  approvalId: string | null;
  status: VoiceCallStatus;
  transport: VoiceTransport;
  twilioCallSid: string | null;
  voiceName: LiveVoiceName;
  durationSec: number;
  transcript: VoiceTranscriptTurn[];
  outcome: VoiceCallOutcome | null;
  appliedUpdates: string[];
  followUpAgents: string[];
  createdBy: string | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface VoiceAutomationRuleDTO {
  id: string;
  orgId: string;
  ruleKey: string;
  name: string;
  description: string;
  partyRole: VoicePartyRole;
  triggerEvent: string;
  autonomyMode: VoiceAutonomyMode;
  enabled: boolean;
  scriptFocus: string;
  updatedAt: string;
}

export interface TwilioVoiceConfigPublic {
  configured: boolean;
  source: "workspace" | "environment" | "none";
  enabled: boolean;
  accountSidMasked: string | null;
  fromNumber: string | null;
  defaultVoice: LiveVoiceName;
  hasAuthToken: boolean;
  updatedAt: string | null;
}

interface TwilioVoiceConfigInternal {
  accountSid: string | null;
  authToken: string | null;
  fromNumber: string | null;
  defaultVoice: LiveVoiceName;
  enabled: boolean;
  source: "workspace" | "environment" | "none";
  updatedAt: string | null;
}

export const VOICE_PARTY_ROLES: VoicePartyRole[] = [
  "WAREHOUSE",
  "SUPPLIER",
  "CUSTOMER",
  "CARRIER",
  "DRIVER",
];

export const DEFAULT_VOICE_AUTOMATION_RULES: Array<{
  ruleKey: string;
  name: string;
  description: string;
  partyRole: VoicePartyRole;
  triggerEvent: string;
  autonomyMode: VoiceAutonomyMode;
  enabled: boolean;
  scriptFocus: string;
}> = [
  {
    ruleKey: "warehouse_pre_arrival",
    name: "Warehouse Pre-Arrival Dock Confirmation",
    description:
      "Calls the destination or origin warehouse before goods arrive to confirm receiving bay availability, unloading window, and forklift/cold-chain readiness.",
    partyRole: "WAREHOUSE",
    triggerEvent: "Shipment IN_TRANSIT, DISPATCHED, or BOOKED approaching warehouse",
    autonomyMode: "AUTO_CALL",
    enabled: true,
    scriptFocus:
      "Confirm receiving dock bay number, inbound unloading slot, and any handling constraints (hazmat/reefer).",
  },
  {
    ruleKey: "supplier_pickup_readiness",
    name: "Supplier Pickup & Stock Readiness Check",
    description:
      "Calls the supplier before carrier dispatch to confirm cargo is packed, labeled, palletized, and staged for pickup.",
    partyRole: "SUPPLIER",
    triggerEvent: "Shipment ALLOCATED, PLANNED, or VALIDATED awaiting pickup",
    autonomyMode: "AUTO_CALL",
    enabled: true,
    scriptFocus:
      "Verify order quantities are staged, commercial/BOL paperwork is ready, and confirm exact pickup gate and window.",
  },
  {
    ruleKey: "customer_delay_advisory",
    name: "Customer Delay & Revised ETA Advisory",
    description:
      "Proactively calls the customer when a delay or corridor risk impacts the delivery window, sharing customer-safe ETA updates only.",
    partyRole: "CUSTOMER",
    triggerEvent: "Shipment delayed or open ETA/transit exception detected",
    autonomyMode: "AUTO_CALL",
    enabled: true,
    scriptFocus:
      "Share revised ETA clearly using customer-safe shipment details only, confirm receiving hours, and note any delivery instructions.",
  },
  {
    ruleKey: "carrier_detention_check",
    name: "Carrier & Driver Transit / Detention Check",
    description:
      "Calls the assigned carrier or driver when telemetry goes quiet or dwell time rises to confirm location, ETA, and dock release.",
    partyRole: "CARRIER",
    triggerEvent: "Stale GPS ping, dock dwell warning, or unconfirmed milestone",
    autonomyMode: "AUTO_CALL",
    enabled: true,
    scriptFocus:
      "Confirm current corridor position, revised arrival time, and whether detention or mechanical assistance is needed.",
  },
  {
    ruleKey: "high_stakes_dispute_gate",
    name: "Cancellation, Claims & Commercial Dispute Gate",
    description:
      "Routes high-stakes calls involving order cancellations, cargo damage claims, refunds, unapproved carrier charges, or executive escalations for operator approval before dialing.",
    partyRole: "CUSTOMER",
    triggerEvent: "Critical claim, cancellation, refund, or commercial dispute",
    autonomyMode: "REQUIRE_APPROVAL",
    enabled: true,
    scriptFocus:
      "Hold outbound dialing until an authorized operator approves the commercial resolution and call objective.",
  },
];

const E164_RE = /^\+[1-9]\d{6,14}$/;
const HIGH_STAKES_OBJECTIVE_RE =
  /\b(cancel|cancellation|refund|claim|damage|damaged|lost cargo|dispute|penalty|settlement|lawsuit|legal|unapproved carrier|compensation|credit note|write[- ]?off|terminate|breach of contract)\b/i;

const VOICE_GEMINI_MODEL = "gemini-4-hydrogen";

export function normalizePartyRole(raw: unknown): VoicePartyRole {
  const upper = String(raw ?? "WAREHOUSE").trim().toUpperCase();
  if (
    upper === "WAREHOUSE" ||
    upper === "SUPPLIER" ||
    upper === "CUSTOMER" ||
    upper === "CARRIER" ||
    upper === "DRIVER"
  ) {
    return upper;
  }
  return "WAREHOUSE";
}

export function normalizeDirection(raw: unknown): VoiceCallDirection {
  return String(raw ?? "OUTBOUND").trim().toUpperCase() === "INBOUND"
    ? "INBOUND"
    : "OUTBOUND";
}

export function validateE164Phone(raw: unknown): {
  valid: boolean;
  normalized: string | null;
  error?: string;
} {
  if (raw == null || String(raw).trim() === "") {
    return { valid: true, normalized: null };
  }
  const compact = String(raw)
    .trim()
    .replace(/[\s().-]+/g, "");
  if (!E164_RE.test(compact)) {
    return {
      valid: false,
      normalized: null,
      error: "Phone number must be in international E.164 format (e.g. +14155552671).",
    };
  }
  return { valid: true, normalized: compact };
}

export function evaluateOutboundCallPolicy(input: {
  direction: VoiceCallDirection;
  partyRole: VoicePartyRole;
  objective: string;
  ruleAutonomyMode?: VoiceAutonomyMode | null;
  forceApproval?: boolean;
}): {
  requiresApproval: boolean;
  policyGate: VoicePolicyGate;
  reason: string;
} {
  if (input.direction === "INBOUND") {
    return {
      requiresApproval: false,
      policyGate: "AUTO_APPROVED",
      reason: "Inbound supply-chain call answered autonomously.",
    };
  }

  if (input.forceApproval) {
    return {
      requiresApproval: true,
      policyGate: "PENDING_APPROVAL",
      reason: "Operator requested pre-dial approval review.",
    };
  }

  if (input.ruleAutonomyMode === "REQUIRE_APPROVAL") {
    return {
      requiresApproval: true,
      policyGate: "PENDING_APPROVAL",
      reason: "Playbook guardrail requires human approval before dialing.",
    };
  }

  const highStakesMatch = input.objective.match(HIGH_STAKES_OBJECTIVE_RE);
  if (highStakesMatch) {
    return {
      requiresApproval: true,
      policyGate: "PENDING_APPROVAL",
      reason: `High-stakes topic detected ("${highStakesMatch[0].toLowerCase()}") — routed to operator approval gate before dialing.`,
    };
  }

  return {
    requiresApproval: false,
    policyGate: "AUTO_APPROVED",
    reason: `Routine ${input.partyRole.toLowerCase()} coordination confirmation cleared for autonomous dialing.`,
  };
}

/**
 * Computes Twilio's standard X-Twilio-Signature (HMAC-SHA1 over URL + sorted POST params).
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  const sortedKeys = Object.keys(params).sort();
  let data = url;
  for (const key of sortedKeys) {
    data += key + (params[key] ?? "");
  }
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  providedSignature: string | null | undefined,
): boolean {
  if (!authToken || !providedSignature) return false;
  const expected = computeTwilioSignature(authToken, url, params);
  const a = Buffer.from(providedSignature.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildTwimlGatherResponse(input: {
  sayText: string;
  actionUrl?: string;
  hangup?: boolean;
  orgName?: string | null;
  partyRole?: VoicePartyRole;
}): string {
  const cleanedSay =
    input.partyRole === "CUSTOMER"
      ? sanitizeSupportOutboundReply(input.sayText, input.orgName)
      : input.sayText;
  const safeSay = escapeXml(cleanedSay.slice(0, 1200));
  const brandDispatch = input.orgName?.trim()
    ? `${escapeXml(input.orgName.trim())} dispatch`
    : "our dispatch team";
  if (input.hangup || !input.actionUrl) {
    return [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<Response>`,
      `  <Say voice="Polly.Joanna-Neural">${safeSay}</Say>`,
      `  <Hangup/>`,
      `</Response>`,
    ].join("\n");
  }
  const safeAction = escapeXml(input.actionUrl);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Response>`,
    `  <Gather input="speech" speechTimeout="auto" language="en-US" action="${safeAction}" method="POST">`,
    `    <Say voice="Polly.Joanna-Neural">${safeSay}</Say>`,
    `  </Gather>`,
    `  <Say voice="Polly.Joanna-Neural">I did not hear a response. Thank you for speaking with ${brandDispatch}. Goodbye.</Say>`,
    `  <Hangup/>`,
    `</Response>`,
  ].join("\n");
}

export function buildRoleScopedVoiceSystemInstruction(input: {
  orgName: string;
  direction: VoiceCallDirection;
  partyRole: VoicePartyRole;
  counterpartyName: string;
  objective: string;
  shipmentContext?: string | null;
  warehouseContext?: string | null;
}): string {
  const roleGuidance: Record<VoicePartyRole, string> = {
    WAREHOUSE:
      "You are calling a warehouse receiving or dispatch desk. Speak concisely like an experienced logistics coordinator. Confirm exact dock bay number, receiving/loading appointment window, pallet count, and special handling readiness (hazmat/reefer) if applicable.",
    SUPPLIER:
      "You are calling a supplier shipping coordinator. Confirm whether goods are packed, labeled, and staged for carrier pickup, verify pickup gate and ready time, and check if commercial/BOL paperwork is complete.",
    CUSTOMER:
      "You are speaking with an external customer. Be warm, transparent, and professional. STRICT PRIVACY BOUNDARY: share ONLY customer-safe shipment status, route cities, and delivery ETA facts provided below. NEVER disclose internal carrier buy rates, supplier pricing, profit margins, or internal agent names. If the customer reports cargo damage, requests a refund/claim, or asks for a human specialist, acknowledge calmly and confirm you are escalating to a specialist immediately.",
    CARRIER:
      "You are speaking with a carrier dispatcher. Be direct and time-efficient. Confirm current transit milestone, updated arrival ETA, trailer/equipment status, and any detention or border hold risks.",
    DRIVER:
      "You are speaking with a commercial driver. Keep sentences very short and easy to answer safely hands-free. Confirm current city/corridor location, arrival ETA, and whether dock unloading or pickup is delayed.",
  };

  const directionLine =
    input.direction === "OUTBOUND"
      ? `This is an OUTBOUND call you placed on behalf of ${input.orgName} to ${input.counterpartyName} (${input.partyRole}). Greet them promptly, identify yourself as the ${input.orgName} automated logistics coordinator, and state the call purpose.`
      : `This is an INBOUND call received by ${input.orgName} from ${input.counterpartyName} (${input.partyRole}). Answer politely, identify yourself as the ${input.orgName} logistics voice desk, and resolve their request using only verified facts below.`;

  return [
    `You are the Supply Chain Voice Agent for ${input.orgName}.`,
    directionLine,
    roleGuidance[input.partyRole],
    `Primary call objective: ${input.objective || "Coordinate live shipment status and confirm next operational milestone."}`,
    "Speak in short, natural spoken sentences (1 to 3 sentences per turn). Never use markdown, bullet points, emojis, or raw JSON.",
    input.shipmentContext ? `Verified shipment context: ${input.shipmentContext}` : "",
    input.warehouseContext ? `Verified warehouse context: ${input.warehouseContext}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

let voiceSchemaReady = false;

export async function ensureVoiceTables(): Promise<void> {
  if (voiceSchemaReady) return;
  try {
    await runSchemaCompatDdl([
      `CREATE TABLE IF NOT EXISTS voice_calls (
         id TEXT PRIMARY KEY,
         org_id UUID NOT NULL,
         direction TEXT NOT NULL,
         party_role TEXT NOT NULL,
         counterparty_name TEXT NOT NULL,
         phone_number TEXT,
         shipment_id TEXT,
         shipment_reference TEXT,
         warehouse_code TEXT,
         objective TEXT NOT NULL,
         trigger_source TEXT NOT NULL,
         rule_key TEXT,
         policy_gate TEXT NOT NULL,
         policy_reason TEXT,
         approval_id TEXT,
         status TEXT NOT NULL,
         transport TEXT NOT NULL,
         twilio_call_sid TEXT,
         voice_name TEXT NOT NULL DEFAULT 'Zephyr',
         duration_sec INTEGER NOT NULL DEFAULT 0,
         transcript JSONB NOT NULL DEFAULT '[]'::jsonb,
         outcome JSONB,
         applied_updates JSONB NOT NULL DEFAULT '[]'::jsonb,
         follow_up_agents JSONB NOT NULL DEFAULT '[]'::jsonb,
         created_by TEXT,
         decided_by TEXT,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         completed_at TIMESTAMPTZ
       )`,
      `CREATE TABLE IF NOT EXISTS voice_automation_rules (
         id TEXT PRIMARY KEY,
         org_id UUID NOT NULL,
         rule_key TEXT NOT NULL,
         name TEXT NOT NULL,
         description TEXT NOT NULL,
         party_role TEXT NOT NULL,
         trigger_event TEXT NOT NULL,
         autonomy_mode TEXT NOT NULL DEFAULT 'AUTO_CALL',
         enabled BOOLEAN NOT NULL DEFAULT true,
         script_focus TEXT NOT NULL,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         UNIQUE (org_id, rule_key)
       )`,
      `CREATE TABLE IF NOT EXISTS twilio_voice_configs (
         org_id UUID PRIMARY KEY,
         account_sid TEXT,
         auth_token_sealed TEXT,
         from_number TEXT,
         default_voice TEXT NOT NULL DEFAULT 'Zephyr',
         enabled BOOLEAN NOT NULL DEFAULT false,
         updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    ]);
    voiceSchemaReady = true;
  } catch {
    // Local store mode or restricted DDL role — continue cleanly
    voiceSchemaReady = true;
  }
}

interface RawVoiceCallRow {
  id: string;
  org_id: string;
  direction: string;
  party_role: string;
  counterparty_name: string;
  phone_number: string | null;
  shipment_id: string | null;
  shipment_reference: string | null;
  warehouse_code: string | null;
  objective: string;
  trigger_source: string;
  rule_key: string | null;
  policy_gate: string;
  policy_reason: string | null;
  approval_id: string | null;
  status: string;
  transport: string;
  twilio_call_sid: string | null;
  voice_name: string;
  duration_sec: number | string;
  transcript: unknown;
  outcome: unknown;
  applied_updates: unknown;
  follow_up_agents: unknown;
  created_by: string | null;
  decided_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  completed_at: Date | string | null;
}

function mapVoiceCallRow(row: RawVoiceCallRow): VoiceCallDTO {
  const transcript: VoiceTranscriptTurn[] = Array.isArray(row.transcript)
    ? (row.transcript as Array<Record<string, unknown>>).map((t) => ({
        speaker:
          t.speaker === "agent" || t.speaker === "counterparty"
            ? t.speaker
            : "system",
        text: String(t.text ?? ""),
        at: String(t.at ?? new Date().toISOString()),
      }))
    : [];
  const outcome =
    row.outcome && typeof row.outcome === "object"
      ? (row.outcome as VoiceCallOutcome)
      : null;

  return {
    id: String(row.id),
    orgId: String(row.org_id),
    direction: normalizeDirection(row.direction),
    partyRole: normalizePartyRole(row.party_role),
    counterpartyName: String(row.counterparty_name ?? "Counterparty"),
    phoneNumber: row.phone_number ?? null,
    shipmentId: row.shipment_id ?? null,
    shipmentReference: row.shipment_reference ?? null,
    warehouseCode: row.warehouse_code ?? null,
    objective: String(row.objective ?? ""),
    triggerSource: (row.trigger_source as VoiceTriggerSource) ?? "MANUAL",
    ruleKey: row.rule_key ?? null,
    policyGate: (row.policy_gate as VoicePolicyGate) ?? "AUTO_APPROVED",
    policyReason: row.policy_reason ?? null,
    approvalId: row.approval_id ?? null,
    status: (row.status as VoiceCallStatus) ?? "QUEUED",
    transport: row.transport === "TWILIO_PSTN" ? "TWILIO_PSTN" : "LIVE_STUDIO",
    twilioCallSid: row.twilio_call_sid ?? null,
    voiceName: normalizeLiveVoice(row.voice_name),
    durationSec: Number(row.duration_sec ?? 0) || 0,
    transcript,
    outcome,
    appliedUpdates: Array.isArray(row.applied_updates)
      ? row.applied_updates.map(String)
      : [],
    followUpAgents: Array.isArray(row.follow_up_agents)
      ? row.follow_up_agents.map(String)
      : [],
    createdBy: row.created_by ?? null,
    decidedBy: row.decided_by ?? null,
    createdAt:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : String(row.created_at ?? new Date().toISOString()),
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : String(row.updated_at ?? new Date().toISOString()),
    completedAt: row.completed_at
      ? row.completed_at instanceof Date
        ? row.completed_at.toISOString()
        : String(row.completed_at)
      : null,
  };
}

export async function listVoiceCalls(
  orgId: string,
  limit = 100,
): Promise<VoiceCallDTO[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listVoiceCalls");
  await ensureVoiceTables();
  const rows = await queryAs<RawVoiceCallRow>(
    verifiedOrgId,
    `SELECT * FROM voice_calls ORDER BY created_at DESC LIMIT $1`,
    [Math.max(1, Math.min(limit, 250))],
  );
  return rows.map(mapVoiceCallRow);
}

export async function getVoiceCallById(
  orgId: string,
  callId: string,
): Promise<VoiceCallDTO | null> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "getVoiceCallById");
  await ensureVoiceTables();
  const rows = await queryAs<RawVoiceCallRow>(
    verifiedOrgId,
    `SELECT * FROM voice_calls WHERE id = $1 LIMIT 1`,
    [callId],
  );
  return rows[0] ? mapVoiceCallRow(rows[0]) : null;
}

export async function getVoiceCallByTwilioSid(
  orgId: string,
  callSid: string,
): Promise<VoiceCallDTO | null> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "getVoiceCallByTwilioSid");
  await ensureVoiceTables();
  const rows = await queryAs<RawVoiceCallRow>(
    verifiedOrgId,
    `SELECT * FROM voice_calls WHERE twilio_call_sid = $1 LIMIT 1`,
    [callSid],
  );
  return rows[0] ? mapVoiceCallRow(rows[0]) : null;
}

export async function listVoiceAutomationRules(
  orgId: string,
): Promise<VoiceAutomationRuleDTO[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listVoiceAutomationRules");
  await ensureVoiceTables();
  const existing = await queryAs<{
    id: string;
    org_id: string;
    rule_key: string;
    name: string;
    description: string;
    party_role: string;
    trigger_event: string;
    autonomy_mode: string;
    enabled: boolean;
    script_focus: string;
    updated_at: Date | string;
  }>(
    verifiedOrgId,
    `SELECT id, org_id, rule_key, name, description, party_role, trigger_event,
            autonomy_mode, enabled, script_focus, updated_at
       FROM voice_automation_rules
      ORDER BY name ASC`,
    [],
  );

  const existingKeys = new Set(existing.map((r) => r.rule_key));
  for (const def of DEFAULT_VOICE_AUTOMATION_RULES) {
    if (!existingKeys.has(def.ruleKey)) {
      await queryAs(
        verifiedOrgId,
        `INSERT INTO voice_automation_rules (
           id, org_id, rule_key, name, description, party_role, trigger_event,
           autonomy_mode, enabled, script_focus, updated_at
         )
         VALUES (
           'vr-' || substr(md5($1 || now()::text), 1, 8),
           app_current_org_id(), $1, $2, $3, $4, $5, $6, $7, $8, now()
         )
         ON CONFLICT (org_id, rule_key) DO NOTHING`,
        [
          def.ruleKey,
          def.name,
          def.description,
          def.partyRole,
          def.triggerEvent,
          def.autonomyMode,
          def.enabled,
          def.scriptFocus,
        ],
      );
    }
  }

  const rows = await queryAs<{
    id: string;
    org_id: string;
    rule_key: string;
    name: string;
    description: string;
    party_role: string;
    trigger_event: string;
    autonomy_mode: string;
    enabled: boolean;
    script_focus: string;
    updated_at: Date | string;
  }>(
    verifiedOrgId,
    `SELECT id, org_id, rule_key, name, description, party_role, trigger_event,
            autonomy_mode, enabled, script_focus, updated_at
       FROM voice_automation_rules
      ORDER BY name ASC`,
    [],
  );

  return rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    ruleKey: r.rule_key,
    name: r.name,
    description: r.description,
    partyRole: normalizePartyRole(r.party_role),
    triggerEvent: r.trigger_event,
    autonomyMode:
      r.autonomy_mode === "REQUIRE_APPROVAL" ? "REQUIRE_APPROVAL" : "AUTO_CALL",
    enabled: r.enabled !== false,
    scriptFocus: r.script_focus,
    updatedAt:
      r.updated_at instanceof Date
        ? r.updated_at.toISOString()
        : String(r.updated_at ?? new Date().toISOString()),
  }));
}

export async function updateVoiceAutomationRule(
  orgId: string,
  ruleKey: string,
  patch: {
    enabled?: boolean;
    autonomyMode?: VoiceAutonomyMode;
    scriptFocus?: string;
  },
): Promise<VoiceAutomationRuleDTO | null> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "updateVoiceAutomationRule");
  const rules = await listVoiceAutomationRules(verifiedOrgId);
  const current = rules.find((r) => r.ruleKey === ruleKey);
  if (!current) return null;

  const nextEnabled = typeof patch.enabled === "boolean" ? patch.enabled : current.enabled;
  const nextMode: VoiceAutonomyMode =
    patch.autonomyMode === "REQUIRE_APPROVAL" || patch.autonomyMode === "AUTO_CALL"
      ? patch.autonomyMode
      : current.autonomyMode;
  const nextFocus =
    typeof patch.scriptFocus === "string" && patch.scriptFocus.trim()
      ? patch.scriptFocus.trim().slice(0, 600)
      : current.scriptFocus;

  const rows = await queryAs<{
    id: string;
    org_id: string;
    rule_key: string;
    name: string;
    description: string;
    party_role: string;
    trigger_event: string;
    autonomy_mode: string;
    enabled: boolean;
    script_focus: string;
    updated_at: Date | string;
  }>(
    verifiedOrgId,
    `UPDATE voice_automation_rules
        SET enabled = $2,
            autonomy_mode = $3,
            script_focus = $4,
            updated_at = now()
      WHERE rule_key = $1
      RETURNING id, org_id, rule_key, name, description, party_role, trigger_event,
                autonomy_mode, enabled, script_focus, updated_at`,
    [ruleKey, nextEnabled, nextMode, nextFocus],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    orgId: r.org_id,
    ruleKey: r.rule_key,
    name: r.name,
    description: r.description,
    partyRole: normalizePartyRole(r.party_role),
    triggerEvent: r.trigger_event,
    autonomyMode:
      r.autonomy_mode === "REQUIRE_APPROVAL" ? "REQUIRE_APPROVAL" : "AUTO_CALL",
    enabled: r.enabled !== false,
    scriptFocus: r.script_focus,
    updatedAt:
      r.updated_at instanceof Date
        ? r.updated_at.toISOString()
        : String(r.updated_at ?? new Date().toISOString()),
  };
}

export async function getTwilioVoiceConfigInternal(
  orgId: string,
): Promise<TwilioVoiceConfigInternal> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "getTwilioVoiceConfigInternal");
  await ensureVoiceTables();
  const rows = await queryAs<{
    account_sid: string | null;
    auth_token_sealed: string | null;
    from_number: string | null;
    default_voice: string | null;
    enabled: boolean;
    updated_at: Date | string;
  }>(
    verifiedOrgId,
    `SELECT account_sid, auth_token_sealed, from_number, default_voice, enabled, updated_at
       FROM twilio_voice_configs
      LIMIT 1`,
    [],
  );

  const rec = rows[0];
  if (rec && rec.account_sid && rec.auth_token_sealed && rec.from_number) {
    return {
      accountSid: rec.account_sid,
      authToken: unsealWebhookSecret(rec.auth_token_sealed),
      fromNumber: rec.from_number,
      defaultVoice: normalizeLiveVoice(rec.default_voice),
      enabled: Boolean(rec.enabled),
      source: "workspace",
      updatedAt:
        rec.updated_at instanceof Date
          ? rec.updated_at.toISOString()
          : String(rec.updated_at ?? new Date().toISOString()),
    };
  }

  const envSid = process.env.TWILIO_ACCOUNT_SID?.trim() || null;
  const envToken = process.env.TWILIO_AUTH_TOKEN?.trim() || null;
  const envFrom = process.env.TWILIO_PHONE_NUMBER?.trim() || null;
  if (envSid && envToken && envFrom) {
    return {
      accountSid: envSid,
      authToken: envToken,
      fromNumber: envFrom,
      defaultVoice: normalizeLiveVoice(rec?.default_voice),
      enabled: rec ? Boolean(rec.enabled) : true,
      source: "environment",
      updatedAt: null,
    };
  }

  return {
    accountSid: null,
    authToken: null,
    fromNumber: null,
    defaultVoice: normalizeLiveVoice(rec?.default_voice),
    enabled: false,
    source: "none",
    updatedAt: null,
  };
}

export async function getTwilioVoiceConfigPublic(
  orgId: string,
): Promise<TwilioVoiceConfigPublic> {
  const cfg = await getTwilioVoiceConfigInternal(orgId);
  const masked =
    cfg.accountSid && cfg.accountSid.length >= 8
      ? `${cfg.accountSid.slice(0, 4)}••••${cfg.accountSid.slice(-4)}`
      : cfg.accountSid
        ? "AC••••"
        : null;
  return {
    configured: Boolean(cfg.accountSid && cfg.authToken && cfg.fromNumber),
    source: cfg.source,
    enabled: cfg.enabled,
    accountSidMasked: masked,
    fromNumber: cfg.fromNumber,
    defaultVoice: cfg.defaultVoice,
    hasAuthToken: Boolean(cfg.authToken),
    updatedAt: cfg.updatedAt,
  };
}

export async function saveTwilioVoiceConfig(
  orgId: string,
  input: {
    accountSid?: string;
    authToken?: string;
    fromNumber?: string;
    defaultVoice?: string;
    enabled?: boolean;
  },
): Promise<
  { ok: true; config: TwilioVoiceConfigPublic } | { ok: false; error: string }
> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "saveTwilioVoiceConfig");
  await ensureVoiceTables();
  const existing = await getTwilioVoiceConfigInternal(verifiedOrgId);

  const accountSid = (input.accountSid?.trim() || existing.accountSid || "").trim();
  const authTokenPlain = (input.authToken?.trim() || existing.authToken || "").trim();
  const fromRaw = (input.fromNumber?.trim() || existing.fromNumber || "").trim();

  if (!accountSid || !/^AC[a-f0-9]{32}$/i.test(accountSid)) {
    return {
      ok: false,
      error: "Twilio Account SID must start with AC followed by 32 hex characters.",
    };
  }
  if (!authTokenPlain || authTokenPlain.length < 16) {
    return {
      ok: false,
      error: "Provide a valid Twilio Auth Token.",
    };
  }
  const phoneCheck = validateE164Phone(fromRaw);
  if (!phoneCheck.valid || !phoneCheck.normalized) {
    return {
      ok: false,
      error: phoneCheck.error || "Twilio From Number must be in E.164 format.",
    };
  }

  const sealed = sealWebhookSecret(authTokenPlain, { allowDerivedKey: true });
  const voice = normalizeLiveVoice(input.defaultVoice ?? existing.defaultVoice);
  const enabled = typeof input.enabled === "boolean" ? input.enabled : true;

  await queryAs(
    verifiedOrgId,
    `INSERT INTO twilio_voice_configs (
       org_id, account_sid, auth_token_sealed, from_number, default_voice, enabled, updated_at
     )
     VALUES (app_current_org_id(), $1, $2, $3, $4, $5, now())
     ON CONFLICT (org_id) DO UPDATE SET
       account_sid = EXCLUDED.account_sid,
       auth_token_sealed = EXCLUDED.auth_token_sealed,
       from_number = EXCLUDED.from_number,
       default_voice = EXCLUDED.default_voice,
       enabled = EXCLUDED.enabled,
       updated_at = now()`,
    [accountSid, sealed, phoneCheck.normalized, voice, enabled],
  );

  return { ok: true, config: await getTwilioVoiceConfigPublic(verifiedOrgId) };
}

export async function disconnectTwilioVoiceConfig(orgId: string): Promise<void> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "disconnectTwilioVoiceConfig");
  await ensureVoiceTables();
  await queryAs(verifiedOrgId, `DELETE FROM twilio_voice_configs`, []);
}

export async function updateVoiceCall(
  orgId: string,
  callId: string,
  patch: Record<string, unknown>,
): Promise<VoiceCallDTO | null> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "updateVoiceCall");
  await ensureVoiceTables();
  const rows = await queryAs<RawVoiceCallRow>(
    verifiedOrgId,
    `UPDATE voice_calls
        SET status = COALESCE($2::jsonb->>'status', status),
            policy_gate = COALESCE($2::jsonb->>'policy_gate', policy_gate),
            policy_reason = CASE WHEN ($2::jsonb ? 'policy_reason') THEN $2::jsonb->>'policy_reason' ELSE policy_reason END,
            approval_id = CASE WHEN ($2::jsonb ? 'approval_id') THEN $2::jsonb->>'approval_id' ELSE approval_id END,
            transport = COALESCE($2::jsonb->>'transport', transport),
            twilio_call_sid = CASE WHEN ($2::jsonb ? 'twilio_call_sid') THEN $2::jsonb->>'twilio_call_sid' ELSE twilio_call_sid END,
            duration_sec = COALESCE(($2::jsonb->>'duration_sec')::integer, duration_sec),
            transcript = CASE WHEN ($2::jsonb ? 'transcript') THEN $2::jsonb->'transcript' ELSE transcript END,
            outcome = CASE WHEN ($2::jsonb ? 'outcome') THEN $2::jsonb->'outcome' ELSE outcome END,
            applied_updates = CASE WHEN ($2::jsonb ? 'applied_updates') THEN $2::jsonb->'applied_updates' ELSE applied_updates END,
            follow_up_agents = CASE WHEN ($2::jsonb ? 'follow_up_agents') THEN $2::jsonb->'follow_up_agents' ELSE follow_up_agents END,
            decided_by = CASE WHEN ($2::jsonb ? 'decided_by') THEN $2::jsonb->>'decided_by' ELSE decided_by END,
            objective = COALESCE($2::jsonb->>'objective', objective),
            completed_at = CASE WHEN ($2::jsonb ? 'completed_at') THEN ($2::jsonb->>'completed_at')::timestamptz ELSE completed_at END,
            updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [callId, JSON.stringify(patch)],
  );
  return rows[0] ? mapVoiceCallRow(rows[0]) : null;
}

export async function placeTwilioOutboundCall(
  orgId: string,
  call: VoiceCallDTO,
  baseUrl: string,
  workspaceWebhookToken?: string | null,
): Promise<{ ok: boolean; sid?: string; error?: string }> {
  const cfg = await getTwilioVoiceConfigInternal(orgId);
  if (!cfg.enabled || !cfg.accountSid || !cfg.authToken || !cfg.fromNumber) {
    return {
      ok: false,
      error: "Twilio phone bridge is not configured for this workspace.",
    };
  }
  const phoneCheck = validateE164Phone(call.phoneNumber);
  if (!phoneCheck.valid || !phoneCheck.normalized) {
    return {
      ok: false,
      error: phoneCheck.error || "A valid E.164 destination phone number is required.",
    };
  }

  const cleanBase = baseUrl.replace(/\/+$/, "");
  const tokenQuery = workspaceWebhookToken
    ? `&workspace=${encodeURIComponent(workspaceWebhookToken)}`
    : "";
  const twimlUrl = `${cleanBase}/api/webhooks/twilio/voice?callId=${encodeURIComponent(call.id)}${tokenQuery}`;
  const statusUrl = `${cleanBase}/api/webhooks/twilio/status?callId=${encodeURIComponent(call.id)}${tokenQuery}`;

  const authHeader = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`, "utf8").toString(
    "base64",
  );
  const form = new URLSearchParams({
    To: phoneCheck.normalized,
    From: cfg.fromNumber,
    Url: twimlUrl,
    Method: "POST",
    StatusCallback: statusUrl,
    StatusCallbackMethod: "POST",
    StatusCallbackEvent: "completed",
  });

  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Calls.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      },
    );
    const data = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };
    if (!res.ok || !data.sid) {
      return {
        ok: false,
        error: data.message || `Twilio API returned HTTP ${res.status}.`,
      };
    }
    return { ok: true, sid: data.sid };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach Twilio Voice API.",
    };
  }
}

export async function dispatchOutboundVoiceCall(
  orgId: string,
  input: {
    direction?: VoiceCallDirection;
    partyRole: VoicePartyRole;
    counterpartyName: string;
    phoneNumber?: string | null;
    shipmentId?: string | null;
    shipmentReference?: string | null;
    warehouseCode?: string | null;
    objective: string;
    triggerSource?: VoiceTriggerSource;
    ruleKey?: string | null;
    ruleAutonomyMode?: VoiceAutonomyMode | null;
    transport?: VoiceTransport;
    voiceName?: string | null;
    forceApproval?: boolean;
    createdBy?: string | null;
    baseUrl?: string | null;
    workspaceWebhookToken?: string | null;
  },
): Promise<
  | { ok: true; call: VoiceCallDTO; twilioNote?: string }
  | { ok: false; error: string }
> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "dispatchOutboundVoiceCall");
  await ensureVoiceTables();

  const direction = normalizeDirection(input.direction ?? "OUTBOUND");
  const partyRole = normalizePartyRole(input.partyRole);
  const counterpartyName = input.counterpartyName.trim().slice(0, 120);
  const objective = input.objective.trim().slice(0, 800);

  if (!counterpartyName) {
    return { ok: false, error: "Counterparty name is required." };
  }
  if (!objective) {
    return { ok: false, error: "Call objective is required." };
  }

  const phoneCheck = validateE164Phone(input.phoneNumber);
  if (!phoneCheck.valid) {
    return { ok: false, error: phoneCheck.error || "Invalid phone number." };
  }

  let resolvedShipmentId = input.shipmentId ?? null;
  let resolvedShipmentRef = input.shipmentReference?.trim().toUpperCase() || null;

  if (resolvedShipmentRef && !resolvedShipmentId) {
    const found = await queryAs<{ id: string; reference: string }>(
      verifiedOrgId,
      `SELECT id, reference FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
      [resolvedShipmentRef],
    );
    if (found[0]) {
      resolvedShipmentId = found[0].id;
      resolvedShipmentRef = found[0].reference;
    }
  }

  const policy = evaluateOutboundCallPolicy({
    direction,
    partyRole,
    objective,
    ruleAutonomyMode: input.ruleAutonomyMode,
    forceApproval: input.forceApproval,
  });

  const callId = `vc-${randomUUID().slice(0, 10)}`;
  const voiceName = normalizeLiveVoice(input.voiceName);
  const triggerSource: VoiceTriggerSource = input.triggerSource ?? "MANUAL";
  let transport: VoiceTransport =
    input.transport === "TWILIO_PSTN" ? "TWILIO_PSTN" : "LIVE_STUDIO";
  let status: VoiceCallStatus = policy.requiresApproval
    ? "AWAITING_APPROVAL"
    : triggerSource === "STUDIO"
      ? "IN_PROGRESS"
      : "QUEUED";
  let approvalId: string | null = null;

  if (policy.requiresApproval) {
    const token = randomUUID().replace(/-/g, "");
    const approvalSummary = `Voice Agent outbound call to ${counterpartyName} (${partyRole})${resolvedShipmentRef ? ` · ${resolvedShipmentRef}` : ""}`;
    try {
      const aprRows = await queryAs<{ id: string }>(
        verifiedOrgId,
        `INSERT INTO approvals (
           shipment_id, proposed_action_id, token, summary, rationale, amount_minor, currency
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          resolvedShipmentId ?? "",
          callId,
          token,
          approvalSummary,
          `${policy.reason} Objective: ${objective}`,
          "0",
          "USD",
        ],
      );
      approvalId = aprRows[0]?.id ?? null;
    } catch {
      approvalId = null;
    }
  }

  const initialTranscript: VoiceTranscriptTurn[] = [
    {
      speaker: "system",
      text: policy.requiresApproval
        ? `Call queued for operator approval: ${policy.reason}`
        : `Call initialized (${direction} · ${partyRole}) — ${objective}`,
      at: new Date().toISOString(),
    },
  ];

  const rows = await queryAs<RawVoiceCallRow>(
    verifiedOrgId,
    `INSERT INTO voice_calls (
       id, org_id, direction, party_role, counterparty_name, phone_number,
       shipment_id, shipment_reference, warehouse_code, objective,
       trigger_source, rule_key, policy_gate, policy_reason, approval_id,
       status, transport, twilio_call_sid, voice_name, duration_sec,
       transcript, outcome, applied_updates, follow_up_agents, created_by
     )
     VALUES (
       $1, app_current_org_id(), $2, $3, $4, $5,
       $6, $7, $8, $9,
       $10, $11, $12, $13, $14,
       $15, $16, $17, $18, $19,
       $20::jsonb, $21::jsonb, $22::jsonb, $23::jsonb, $24
     )
     RETURNING *`,
    [
      callId,
      direction,
      partyRole,
      counterpartyName,
      phoneCheck.normalized,
      resolvedShipmentId,
      resolvedShipmentRef,
      input.warehouseCode?.trim().toUpperCase() || null,
      objective,
      triggerSource,
      input.ruleKey ?? null,
      policy.policyGate,
      policy.reason,
      approvalId,
      status,
      transport,
      null,
      voiceName,
      0,
      JSON.stringify(initialTranscript),
      null,
      JSON.stringify([]),
      JSON.stringify([]),
      input.createdBy ?? "voice-agent",
    ],
  );

  let call = rows[0] ? mapVoiceCallRow(rows[0]) : null;
  if (!call) {
    return { ok: false, error: "Could not persist voice call record." };
  }

  let twilioNote: string | undefined;
  if (
    !policy.requiresApproval &&
    transport === "TWILIO_PSTN" &&
    phoneCheck.normalized &&
    input.baseUrl
  ) {
    const dial = await placeTwilioOutboundCall(
      verifiedOrgId,
      call,
      input.baseUrl,
      input.workspaceWebhookToken,
    );
    if (dial.ok && dial.sid) {
      const updated = await updateVoiceCall(verifiedOrgId, call.id, {
        status: "DIALING",
        twilio_call_sid: dial.sid,
      });
      if (updated) call = updated;
      twilioNote = `Twilio outbound call dialing (${dial.sid}).`;
    } else {
      // Keep the call ready in Live Studio if Twilio isn't configured yet
      transport = "LIVE_STUDIO";
      status = "QUEUED";
      const updated = await updateVoiceCall(verifiedOrgId, call.id, {
        transport: "LIVE_STUDIO",
        status: "QUEUED",
        transcript: [
          ...call.transcript,
          {
            speaker: "system",
            text: `Twilio bridge skipped (${dial.error}). Ready to launch in Live Call Studio.`,
            at: new Date().toISOString(),
          },
        ],
      });
      if (updated) call = updated;
      twilioNote = dial.error;
    }
  }

  return { ok: true, call, twilioNote };
}

export async function decideVoiceCallApproval(
  orgId: string,
  callId: string,
  decision: "APPROVED" | "REJECTED",
  decidedBy: string,
  baseUrl?: string | null,
  workspaceWebhookToken?: string | null,
): Promise<
  { ok: true; call: VoiceCallDTO; note?: string } | { ok: false; error: string }
> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "decideVoiceCallApproval");
  const existing = await getVoiceCallById(verifiedOrgId, callId);
  if (!existing) {
    return { ok: false, error: "Voice call not found." };
  }
  if (existing.policyGate !== "PENDING_APPROVAL") {
    return { ok: false, error: "This call is not awaiting approval." };
  }

  if (existing.approvalId) {
    await queryAs(
      verifiedOrgId,
      `UPDATE approvals SET state = $1, decided_by = $2, decided_at = now() WHERE id = $3`,
      [decision, decidedBy, existing.approvalId],
    ).catch(() => {});
  }

  if (decision === "REJECTED") {
    const rejected = await updateVoiceCall(verifiedOrgId, callId, {
      policy_gate: "REJECTED",
      status: "REJECTED",
      decided_by: decidedBy,
      completed_at: new Date().toISOString(),
      transcript: [
        ...existing.transcript,
        {
          speaker: "system",
          text: `Outbound call rejected by ${decidedBy}.`,
          at: new Date().toISOString(),
        },
      ],
    });
    return rejected
      ? { ok: true, call: rejected, note: "Outbound call rejected." }
      : { ok: false, error: "Failed to update call." };
  }

  let nextStatus: VoiceCallStatus = "QUEUED";
  let nextSid = existing.twilioCallSid;
  let note = "Call approved and queued for dialing.";

  if (existing.phoneNumber && baseUrl) {
    const dial = await placeTwilioOutboundCall(
      verifiedOrgId,
      existing,
      baseUrl,
      workspaceWebhookToken,
    );
    if (dial.ok && dial.sid) {
      nextStatus = "DIALING";
      nextSid = dial.sid;
      note = `Approved and dialing via Twilio (${dial.sid}).`;
    } else {
      note = `Approved and ready in Live Call Studio (${dial.error}).`;
    }
  }

  const updated = await updateVoiceCall(verifiedOrgId, callId, {
    policy_gate: "APPROVED",
    status: nextStatus,
    twilio_call_sid: nextSid,
    decided_by: decidedBy,
    transcript: [
      ...existing.transcript,
      {
        speaker: "system",
        text: `Approved by ${decidedBy}. ${note}`,
        at: new Date().toISOString(),
      },
    ],
  });

  return updated
    ? { ok: true, call: updated, note }
    : { ok: false, error: "Failed to approve call." };
}

export function extractHeuristicOutcome(
  call: Pick<VoiceCallDTO, "partyRole" | "counterpartyName" | "objective" | "shipmentReference">,
  transcript: VoiceTranscriptTurn[],
): VoiceCallOutcome {
  const fullText = transcript
    .filter((t) => t.speaker !== "system")
    .map((t) => t.text)
    .join(" ");
  const counterpartyText = transcript
    .filter((t) => t.speaker === "counterparty")
    .map((t) => t.text)
    .join(" ");
  const dockRegex = /\b(?:dock|bay|gate|door)\s*#?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{1,8})\b/i;
  const dockMatch = counterpartyText.match(dockRegex) ?? fullText.match(dockRegex);
  const etaMatch = fullText.match(
    /\b(?:eta|arrive|arrival|ready|window)\s*(?:at|by|around|is|for)?\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm|utc|gmt)?|tomorrow|today|monday|tuesday|wednesday|thursday|friday|\d+\s*hours?)\b/i,
  );
  const pickupReady =
    call.partyRole === "SUPPLIER"
      ? /\b(ready|staged|packed|loaded|confirmed|available)\b/i.test(fullText)
        ? true
        : /\b(not ready|delayed|shortage|backorder|waiting)\b/i.test(fullText)
          ? false
          : null
      : null;
  const discrepancyFlag =
    /\b(damage|damaged|missing|shortage|delay|delayed|hold|blocked|rejected|refused|customs|breakdown)\b/i.test(
      fullText,
    );
  const escalationNeeded =
    /\b(damage|damaged|claim|refund|cancel|human|manager|supervisor|lost|urgent escalation)\b/i.test(
      fullText,
    );

  const followUps: CoreAgentId[] = [];
  if (call.partyRole === "WAREHOUSE") followUps.push("warehouse-coordination");
  if (call.partyRole === "SUPPLIER") followUps.push("order-management", "warehouse-coordination");
  if (call.partyRole === "CARRIER" || call.partyRole === "DRIVER") {
    followUps.push("route-optimization", "shipment-tracking");
  }
  if (call.partyRole === "CUSTOMER") followUps.push("customer-communication");
  if (discrepancyFlag) followUps.push("exception-resolution");
  if (escalationNeeded) followUps.push("human-escalation");

  const uniqueFollowUps = Array.from(new Set(followUps));
  const summaryParts = [
    `Completed ${call.partyRole.toLowerCase()} voice call with ${call.counterpartyName}`,
    call.shipmentReference ? `for ${call.shipmentReference}` : "",
    dockMatch ? `(confirmed Dock/Bay ${dockMatch[1].toUpperCase()})` : "",
    etaMatch ? `(ETA/window: ${etaMatch[1]})` : "",
    discrepancyFlag ? "— operational discrepancy noted." : "— confirmation recorded.",
  ].filter(Boolean);

  return {
    summary: summaryParts.join(" "),
    confirmedStatus: discrepancyFlag
      ? "DISCREPANCY_REPORTED"
      : dockMatch || etaMatch || pickupReady === true
        ? "CONFIRMED"
        : "LOGGED",
    confirmedDockBay: dockMatch ? dockMatch[1].toUpperCase() : null,
    revisedEta: etaMatch ? etaMatch[1] : null,
    pickupReady,
    discrepancyFlag,
    escalationNeeded,
    escalationReason: escalationNeeded
      ? "Caller raised a high-stakes issue requiring operator follow-up."
      : null,
    recommendedFollowUpAgents: uniqueFollowUps,
    appliedUpdates: [],
  };
}

export async function generateTwilioVoiceTurnReply(
  orgId: string,
  orgName: string,
  call: VoiceCallDTO,
  callerSpeech: string,
): Promise<{ reply: string; shouldHangup: boolean }> {
  const ai = getGeminiClient();
  const contextNote = await buildCallEntityContext(orgId, call);
  const systemInstruction = buildRoleScopedVoiceSystemInstruction({
    orgName,
    direction: call.direction,
    partyRole: call.partyRole,
    counterpartyName: call.counterpartyName,
    objective: call.objective,
    shipmentContext: contextNote.shipmentContext,
    warehouseContext: contextNote.warehouseContext,
  });

  if (ai) {
    try {
      const historyLines = call.transcript
        .slice(-10)
        .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
        .join("\n");
      const res = await ai.models.generateContent({
        model: VOICE_GEMINI_MODEL,
        contents: [
          `Recent call transcript:\n${historyLines || "(start of call)"}`,
          `Latest caller speech: "${callerSpeech}"`,
          "Respond with the next concise spoken turn (1-2 sentences) and whether the call objective is fully confirmed so we can politely end the call.",
        ].join("\n\n"),
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              shouldHangup: { type: Type.BOOLEAN },
            },
            required: ["reply", "shouldHangup"],
          },
        },
      });
      const parsed = JSON.parse(res.text || "{}") as {
        reply?: string;
        shouldHangup?: boolean;
      };
      if (typeof parsed.reply === "string" && parsed.reply.trim()) {
        return {
          reply: parsed.reply.trim().slice(0, 600),
          shouldHangup: Boolean(parsed.shouldHangup),
        };
      }
    } catch {
      // Fall through to deterministic voice turn reply
    }
  }

  const endCue = /\b(goodbye|bye|thanks|thank you|all set|that's all|confirmed)\b/i.test(
    callerSpeech,
  );
  if (endCue) {
    return {
      reply: `Thank you for confirming with ${orgName}. I have updated our logistics schedule and notified the team. Have a great day.`,
      shouldHangup: true,
    };
  }
  return {
    reply: `Thank you for that update regarding ${call.shipmentReference ?? call.warehouseCode ?? "your shipment"}. Could you also confirm the exact dock or time window so our planning team can lock it in?`,
    shouldHangup: false,
  };
}

export async function buildCallEntityContext(
  orgId: string,
  call: Pick<VoiceCallDTO, "partyRole" | "shipmentReference" | "warehouseCode">,
): Promise<{ shipmentContext: string | null; warehouseContext: string | null }> {
  let shipmentContext: string | null = null;
  let warehouseContext: string | null = null;

  if (call.shipmentReference) {
    const rows = await queryAs<{
      reference: string;
      state: string;
      origin: Record<string, unknown>;
      destination: Record<string, unknown>;
      cargo: Record<string, unknown>;
      deadline: Date | string;
      plan: Record<string, unknown> | null;
    }>(
      orgId,
      `SELECT reference, state, origin, destination, cargo, deadline, plan
         FROM shipments
        WHERE upper(reference) = upper($1)
        LIMIT 1`,
      [call.shipmentReference],
    );
    const s = rows[0];
    if (s) {
      const originCity = String(s.origin?.city ?? "Origin");
      const destCity = String(s.destination?.city ?? "Destination");
      const deadlineStr =
        s.deadline instanceof Date
          ? s.deadline.toISOString().slice(0, 16).replace("T", " ")
          : String(s.deadline ?? "").slice(0, 16);
      if (call.partyRole === "CUSTOMER") {
        // Strictly customer-allowlisted facts only (zero carrier costs/margins/internal details)
        shipmentContext = `Reference ${s.reference}, status ${s.state}, route ${originCity} to ${destCity}, scheduled delivery deadline ${deadlineStr}.`;
      } else {
        const cargoDesc = String(s.cargo?.description ?? "General freight");
        const weight = s.cargo?.weight_kg ? `${s.cargo.weight_kg}kg` : "";
        const flags = [
          s.cargo?.hazmat ? "HAZMAT" : "",
          s.cargo?.reefer ? "TEMPERATURE-CONTROLLED" : "",
        ]
          .filter(Boolean)
          .join(", ");
        const vehicle = s.plan?.vehicle ? `vehicle ${String(s.plan.vehicle)}` : "";
        shipmentContext = `Reference ${s.reference}, status ${s.state}, route ${originCity} to ${destCity}, cargo ${cargoDesc} ${weight} ${flags}, ${vehicle}, deadline ${deadlineStr}.`
          .replace(/\s+/g, " ")
          .trim();
      }
    }
  }

  if (call.warehouseCode) {
    const whRows = await queryAs<{
      code: string;
      name: string;
      city: string;
      country: string;
      dispatch_lead_hours: string | number;
      handles_hazmat: boolean;
      handles_reefer: boolean;
    }>(
      orgId,
      `SELECT w.code, w.name,
              COALESCE(l.city, '') AS city,
              COALESCE(l.country, '') AS country,
              w.dispatch_lead_hours, w.handles_hazmat, w.handles_reefer
         FROM warehouses w
         LEFT JOIN locations l ON l.id = w.location_id
        WHERE upper(w.code) = upper($1)
        LIMIT 1`,
      [call.warehouseCode],
    );
    const w = whRows[0];
    if (w) {
      warehouseContext = `Warehouse ${w.code} (${w.name}) in ${w.city}, ${w.country}, dispatch lead ${w.dispatch_lead_hours}h, hazmat=${w.handles_hazmat ? "yes" : "no"}, reefer=${w.handles_reefer ? "yes" : "no"}.`;
    }
  }

  return { shipmentContext, warehouseContext };
}

export async function finalizeVoiceCallOutcome(
  orgId: string,
  callId: string,
  input: {
    transcript: VoiceTranscriptTurn[];
    durationSec?: number;
    actor?: string;
    status?: "COMPLETED" | "FAILED";
  },
): Promise<
  | { ok: true; call: VoiceCallDTO; outcome: VoiceCallOutcome }
  | { ok: false; error: string }
> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "finalizeVoiceCallOutcome");
  const existing = await getVoiceCallById(verifiedOrgId, callId);
  if (!existing) {
    return { ok: false, error: "Voice call not found." };
  }

  if (
    existing.completedAt !== null &&
    (existing.status === "COMPLETED" || existing.status === "FAILED") &&
    existing.outcome
  ) {
    return { ok: true, call: existing, outcome: existing.outcome };
  }

  const sanitizedTranscript: VoiceTranscriptTurn[] = (
    input.transcript.length > 0 ? input.transcript : existing.transcript
  )
    .filter((t) => t && typeof t.text === "string" && t.text.trim().length > 0)
    .slice(-120)
    .map((t) => ({
      speaker:
        t.speaker === "agent" || t.speaker === "counterparty"
          ? t.speaker
          : "system",
      text: t.text.trim().slice(0, 1200),
      at: t.at || new Date().toISOString(),
    }));

  let outcome = extractHeuristicOutcome(existing, sanitizedTranscript);

  const ai = getGeminiClient();
  if (ai && sanitizedTranscript.some((t) => t.speaker !== "system")) {
    try {
      const transcriptText = sanitizedTranscript
        .map((t) => `${t.speaker.toUpperCase()}: ${t.text}`)
        .join("\n");
      const res = await ai.models.generateContent({
        model: VOICE_GEMINI_MODEL,
        contents: [
          `Call metadata: direction=${existing.direction}, partyRole=${existing.partyRole}, counterparty="${existing.counterpartyName}", shipment="${existing.shipmentReference ?? "none"}", warehouse="${existing.warehouseCode ?? "none"}", objective="${existing.objective}".`,
          `Transcript:\n${transcriptText}`,
          "Extract the structured operational outcome and list which LogisOps specialist agents should run next.",
        ].join("\n\n"),
        config: {
          systemInstruction:
            "You are the post-call supply chain intelligence extractor for LogisOps. Be factual and grounded strictly in the transcript. Allowed follow-up agent IDs: warehouse-coordination, route-optimization, shipment-tracking, shipment-management, order-management, exception-resolution, customer-communication, human-escalation.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              confirmedStatus: { type: Type.STRING },
              confirmedDockBay: { type: Type.STRING, nullable: true },
              revisedEta: { type: Type.STRING, nullable: true },
              pickupReady: { type: Type.BOOLEAN, nullable: true },
              discrepancyFlag: { type: Type.BOOLEAN },
              escalationNeeded: { type: Type.BOOLEAN },
              escalationReason: { type: Type.STRING, nullable: true },
              recommendedFollowUpAgents: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              "summary",
              "confirmedStatus",
              "discrepancyFlag",
              "escalationNeeded",
              "recommendedFollowUpAgents",
            ],
          },
        },
      });
      const parsed = JSON.parse(res.text || "{}") as Partial<VoiceCallOutcome>;
      const validFollowUps = new Set<CoreAgentId>([
        "warehouse-coordination",
        "route-optimization",
        "shipment-tracking",
        "shipment-management",
        "order-management",
        "exception-resolution",
        "customer-communication",
        "human-escalation",
      ]);
      const aiAgents = Array.isArray(parsed.recommendedFollowUpAgents)
        ? (parsed.recommendedFollowUpAgents.filter((id) =>
            validFollowUps.has(id as CoreAgentId),
          ) as CoreAgentId[])
        : outcome.recommendedFollowUpAgents;

      outcome = {
        summary:
          typeof parsed.summary === "string" && parsed.summary.trim()
            ? parsed.summary.trim().slice(0, 600)
            : outcome.summary,
        confirmedStatus:
          typeof parsed.confirmedStatus === "string" && parsed.confirmedStatus.trim()
            ? parsed.confirmedStatus.trim().slice(0, 60)
            : outcome.confirmedStatus,
        confirmedDockBay:
          typeof parsed.confirmedDockBay === "string" && parsed.confirmedDockBay.trim()
            ? parsed.confirmedDockBay.trim().slice(0, 40)
            : outcome.confirmedDockBay,
        revisedEta:
          typeof parsed.revisedEta === "string" && parsed.revisedEta.trim()
            ? parsed.revisedEta.trim().slice(0, 80)
            : outcome.revisedEta,
        pickupReady:
          typeof parsed.pickupReady === "boolean"
            ? parsed.pickupReady
            : outcome.pickupReady,
        discrepancyFlag: Boolean(parsed.discrepancyFlag),
        escalationNeeded: Boolean(parsed.escalationNeeded),
        escalationReason:
          typeof parsed.escalationReason === "string" && parsed.escalationReason.trim()
            ? parsed.escalationReason.trim().slice(0, 280)
            : outcome.escalationReason,
        recommendedFollowUpAgents:
          aiAgents.length > 0 ? aiAgents : outcome.recommendedFollowUpAgents,
        appliedUpdates: [],
      };
    } catch {
      // Keep heuristic extraction on transient AI errors
    }
  }

  const appliedUpdates: string[] = [];
  const actor = input.actor?.trim() || "voice-agent";

  // 1. Auto-update linked shipment milestone timeline
  if (existing.shipmentId) {
    try {
      await queryAs(
        verifiedOrgId,
        `INSERT INTO shipment_events (shipment_id, type, from_state, to_state, payload, actor)
         VALUES ($1, $2, NULL, NULL, $3::jsonb, $4)`,
        [
          existing.shipmentId,
          "voice.call_completed",
          JSON.stringify({
            callId: existing.id,
            direction: existing.direction,
            partyRole: existing.partyRole,
            counterpartyName: existing.counterpartyName,
            summary: outcome.summary,
            confirmedStatus: outcome.confirmedStatus,
            confirmedDockBay: outcome.confirmedDockBay,
            revisedEta: outcome.revisedEta,
            pickupReady: outcome.pickupReady,
          }),
          actor,
        ],
      );
      appliedUpdates.push(
        `Appended voice milestone to shipment ${existing.shipmentReference ?? existing.shipmentId}${
          outcome.confirmedDockBay ? ` (Dock ${outcome.confirmedDockBay})` : ""
        }${outcome.revisedEta ? ` (ETA ${outcome.revisedEta})` : ""}`,
      );
    } catch {
      // Non-fatal if shipment was archived
    }

    // 2. Raise an operational exception automatically if discrepancy/escalation surfaced
    if (outcome.discrepancyFlag || outcome.escalationNeeded) {
      try {
        await queryAs(
          verifiedOrgId,
          `INSERT INTO exceptions (shipment_id, kind, severity, detected_by, summary, detail)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            existing.shipmentId,
            outcome.escalationNeeded ? "VOICE_ESCALATION" : "VOICE_DISCREPANCY",
            outcome.escalationNeeded ? "HIGH" : "MEDIUM",
            "voice-agent",
            outcome.escalationReason || outcome.summary,
            JSON.stringify({
              summary: outcome.summary,
              callId: existing.id,
              partyRole: existing.partyRole,
              counterpartyName: existing.counterpartyName,
            }),
          ],
        );
        appliedUpdates.push(
          `Opened ${outcome.escalationNeeded ? "HIGH" : "MEDIUM"} exception on ${existing.shipmentReference ?? existing.shipmentId}`,
        );
      } catch {
        // Non-fatal
      }
    }
  }

  // 3. Log call summary into 360° Communications log
  try {
    await queryAs(
      verifiedOrgId,
      `INSERT INTO communications
         (shipment_id, channel, direction, recipient, subject, body, state, safety_checked)
       VALUES ($1, 'VOICE', $2, $3, $4, $5, 'SENT', true)`,
      [
        existing.shipmentId,
        existing.direction,
        existing.phoneNumber || existing.counterpartyName,
        `Voice Agent (${existing.partyRole}) · ${existing.counterpartyName}${
          existing.shipmentReference ? ` · ${existing.shipmentReference}` : ""
        }`,
        outcome.summary,
      ],
    );
    appliedUpdates.push("Recorded call transcript summary in 360° Communications log");
  } catch {
    // Non-fatal
  }

  // 4. Record agent_run audit entry and enqueue downstream specialist work items
  const triggeredAgents: string[] = [];
  for (const agentId of outcome.recommendedFollowUpAgents.slice(0, 4)) {
    try {
      await queryAs(
        verifiedOrgId,
        `INSERT INTO work_items (shipment_id, kind, state, payload)
         VALUES ($1, $2, 'PENDING', $3::jsonb)`,
        [
          existing.shipmentId,
          `agent.followup.${agentId}`,
          JSON.stringify({
            sourceCallId: existing.id,
            agentId,
            shipmentReference: existing.shipmentReference,
            warehouseCode: existing.warehouseCode,
            summary: outcome.summary,
          }),
        ],
      );
      triggeredAgents.push(agentId);
    } catch {
      // Non-fatal
    }
  }
  if (triggeredAgents.length > 0) {
    appliedUpdates.push(
      `Dispatched follow-up agents: ${triggeredAgents.join(", ")}`,
    );
  }

  try {
    await queryAs(
      verifiedOrgId,
      `INSERT INTO agent_runs
         (shipment_id, agent, job, model, status, latency_ms, prompt_tokens, completion_tokens, response)
       VALUES ($1, 'voice-agent', 'voice.post_call_sync', $2, 'OK', 120, NULL, NULL, $3::jsonb)`,
      [
        existing.shipmentId,
        VOICE_GEMINI_MODEL,
        JSON.stringify({
          reasoning: outcome.confirmedStatus,
          text: outcome.summary,
        }),
      ],
    );
  } catch {
    // Non-fatal
  }

  outcome.appliedUpdates = appliedUpdates;

  const updated = await updateVoiceCall(verifiedOrgId, existing.id, {
    status: input.status ?? "COMPLETED",
    duration_sec:
      typeof input.durationSec === "number"
        ? Math.max(0, Math.round(input.durationSec))
        : existing.durationSec,
    transcript: sanitizedTranscript,
    outcome,
    applied_updates: appliedUpdates,
    follow_up_agents: triggeredAgents,
    completed_at: new Date().toISOString(),
  });

  if (!updated) {
    return { ok: false, error: "Could not save call completion outcome." };
  }

  return { ok: true, call: updated, outcome };
}

export async function scanOperationsAndTriggerCalls(
  orgId: string,
  actor: string,
  baseUrl?: string | null,
  workspaceWebhookToken?: string | null,
): Promise<{
  scannedShipments: number;
  scannedWarehouses: number;
  triggeredCalls: VoiceCallDTO[];
  skippedExisting: number;
}> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "scanOperationsAndTriggerCalls");
  const [rules, existingCalls, shipments, warehouses, exceptions] =
    await Promise.all([
      listVoiceAutomationRules(verifiedOrgId),
      listVoiceCalls(verifiedOrgId, 150),
      queryAs<{
        id: string;
        reference: string;
        state: string;
        customer_ref: string | null;
        origin: Record<string, unknown>;
        destination: Record<string, unknown>;
        cargo: Record<string, unknown>;
      }>(
        verifiedOrgId,
        `SELECT id, reference, state, customer_ref, origin, destination, cargo
           FROM shipments
          ORDER BY updated_at DESC
          LIMIT 30`,
        [],
      ),
      queryAs<{
        code: string;
        name: string;
        city: string;
        country: string;
        active: boolean;
      }>(
        verifiedOrgId,
        `SELECT w.code, w.name,
                COALESCE(l.city, '') AS city,
                COALESCE(l.country, '') AS country,
                w.active
           FROM warehouses w
           LEFT JOIN locations l ON l.id = w.location_id
          ORDER BY w.code
          LIMIT 25`,
        [],
      ),
      queryAs<{
        shipment_id: string;
        kind: string;
        severity: string;
        state: string;
      }>(
        verifiedOrgId,
        `SELECT shipment_id, kind, severity, state
           FROM exceptions
          WHERE state <> 'RESOLVED'
          LIMIT 30`,
        [],
      ),
    ]);

  const ruleMap = new Map(rules.map((r) => [r.ruleKey, r]));
  const activeKeySet = new Set(
    existingCalls
      .filter((c) => c.status !== "FAILED" && c.status !== "REJECTED")
      .map(
        (c) =>
          `${c.ruleKey ?? "manual"}::${c.shipmentReference ?? ""}::${c.warehouseCode ?? ""}`,
      ),
  );

  const triggeredCalls: VoiceCallDTO[] = [];
  let skippedExisting = 0;
  const MAX_NEW_PER_SCAN = 4;

  const tryCreate = async (params: {
    ruleKey: string;
    partyRole: VoicePartyRole;
    counterpartyName: string;
    phoneNumber?: string | null;
    shipmentId?: string | null;
    shipmentReference?: string | null;
    warehouseCode?: string | null;
    objective: string;
  }) => {
    if (triggeredCalls.length >= MAX_NEW_PER_SCAN) return;
    const rule = ruleMap.get(params.ruleKey);
    if (!rule || !rule.enabled) return;

    const dedupeKey = `${params.ruleKey}::${params.shipmentReference ?? ""}::${params.warehouseCode ?? ""}`;
    if (activeKeySet.has(dedupeKey)) {
      skippedExisting += 1;
      return;
    }

    const res = await dispatchOutboundVoiceCall(verifiedOrgId, {
      direction: "OUTBOUND",
      partyRole: params.partyRole,
      counterpartyName: params.counterpartyName,
      phoneNumber: params.phoneNumber ?? null,
      shipmentId: params.shipmentId ?? null,
      shipmentReference: params.shipmentReference ?? null,
      warehouseCode: params.warehouseCode ?? null,
      objective: params.objective,
      triggerSource: "AGENT_AUTO",
      ruleKey: params.ruleKey,
      ruleAutonomyMode: rule.autonomyMode,
      transport: params.phoneNumber ? "TWILIO_PSTN" : "LIVE_STUDIO",
      createdBy: actor,
      baseUrl,
      workspaceWebhookToken,
    });
    if (res.ok) {
      activeKeySet.add(dedupeKey);
      triggeredCalls.push(res.call);
    }
  };

  const openExcByShip = new Map<string, { kind: string; severity: string }>();
  for (const e of exceptions) {
    if (!openExcByShip.has(e.shipment_id)) {
      openExcByShip.set(e.shipment_id, { kind: e.kind, severity: e.severity });
    }
  }

  for (const s of shipments) {
    if (triggeredCalls.length >= MAX_NEW_PER_SCAN) break;
    const originCity = String(s.origin?.city ?? "Origin");
    const destCity = String(s.destination?.city ?? "Destination");
    const originPhone =
      typeof s.origin?.contact_phone === "string" ? s.origin.contact_phone : null;
    const destPhone =
      typeof s.destination?.contact_phone === "string"
        ? s.destination.contact_phone
        : null;
    const openExc = openExcByShip.get(s.id);

    // 1. In-transit or booked shipment arriving -> call destination warehouse
    if (["IN_TRANSIT", "DISPATCHED", "BOOKED"].includes(s.state)) {
      const matchedWh =
        warehouses.find(
          (w) =>
            w.active &&
            w.city &&
            destCity.toLowerCase().includes(w.city.toLowerCase()),
        ) ?? warehouses.find((w) => w.active);
      await tryCreate({
        ruleKey: "warehouse_pre_arrival",
        partyRole: "WAREHOUSE",
        counterpartyName: matchedWh
          ? `${matchedWh.name} (${matchedWh.code})`
          : `${destCity} Receiving Warehouse`,
        phoneNumber: destPhone,
        shipmentId: s.id,
        shipmentReference: s.reference,
        warehouseCode: matchedWh?.code ?? null,
        objective: `Confirm inbound receiving dock bay and unloading slot for shipment ${s.reference} arriving from ${originCity} to ${destCity}.`,
      });
    }

    // 2. Allocated / planned / validated shipment -> call supplier to confirm pickup readiness
    if (["ALLOCATED", "PLANNED", "VALIDATED", "DRAFT"].includes(s.state)) {
      const supplierName =
        typeof s.origin?.contact_name === "string" && s.origin.contact_name.trim()
          ? s.origin.contact_name.trim()
          : `${originCity} Supplier Dispatch`;
      await tryCreate({
        ruleKey: "supplier_pickup_readiness",
        partyRole: "SUPPLIER",
        counterpartyName: supplierName,
        phoneNumber: originPhone,
        shipmentId: s.id,
        shipmentReference: s.reference,
        objective: `Verify stock is packed, labeled, and staged for pickup on shipment ${s.reference} (${originCity} to ${destCity}) and confirm pickup gate.`,
      });
    }

    // 3. Exception / delay -> call customer (or approval gate if critical)
    if (s.state === "EXCEPTION" || openExc) {
      const isCritical = openExc?.severity === "CRITICAL";
      await tryCreate({
        ruleKey: isCritical ? "high_stakes_dispute_gate" : "customer_delay_advisory",
        partyRole: "CUSTOMER",
        counterpartyName: s.customer_ref || `${destCity} Consignee`,
        phoneNumber: destPhone,
        shipmentId: s.id,
        shipmentReference: s.reference,
        objective: isCritical
          ? `Urgent claim and critical incident resolution call regarding shipment ${s.reference} (${openExc?.kind ?? "EXCEPTION"}).`
          : `Proactive customer delay and revised ETA update for shipment ${s.reference} heading to ${destCity}.`,
      });
    }
  }

  // 4. If no shipments triggered calls yet, check active warehouses for scheduled dock readiness check
  if (triggeredCalls.length === 0 && warehouses.length > 0) {
    const firstWh = warehouses.find((w) => w.active) ?? warehouses[0];
    await tryCreate({
      ruleKey: "warehouse_pre_arrival",
      partyRole: "WAREHOUSE",
      counterpartyName: `${firstWh.name} (${firstWh.code})`,
      warehouseCode: firstWh.code,
      objective: `Daily receiving dock capacity and dispatch readiness confirmation with ${firstWh.name} (${firstWh.city}).`,
    });
  }

  return {
    scannedShipments: shipments.length,
    scannedWarehouses: warehouses.length,
    triggeredCalls,
    skippedExisting,
  };
}
