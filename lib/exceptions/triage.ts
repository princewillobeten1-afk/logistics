import {
  estimateCargoLiabilityCap,
  type LiabilityEstimate,
  type LiabilityRegime,
} from "@/lib/claims/liability";
import type { CoreAgentId } from "@/lib/agents/catalog";

export type ExceptionAutonomyDecision = "AUTONOMOUS_RESOLVE" | "ESCALATE_HUMAN";

export interface ExceptionTriageInput {
  kind: string;
  severity: string;
  summary?: string | null;
  primarySector?: string | null;
  mode?: string | null;
  weightKg?: number | null;
  packages?: number | null;
  estimatedRecoveryCostMinor?: number | null;
  maxAutoSpendMinor?: number | null;
  claimedUsd?: number | null;
}

export interface ExceptionTriageResult {
  kind: string;
  severity: string;
  autonomyDecision: ExceptionAutonomyDecision;
  requiresHumanApproval: boolean;
  targetSpecialistAgent: CoreAgentId;
  escalationReason: string | null;
  playbookSteps: string[];
  liabilityEstimate: LiabilityEstimate | null;
}

const ALWAYS_ESCALATE_KINDS = new Set([
  "TEMPERATURE_EXCURSION",
  "COLD_CHAIN_BREACH",
  "HANDLING_COMPLIANCE_BLOCK",
  "SCOPE_MISMATCH",
  "FRAUD_RISK",
  "DOUBLE_BROKERING",
  "CUSTOMS_HOLD",
  "CARGO_DAMAGE",
  "CARGO_LOSS",
  "CLAIM",
  "OUT_OF_SERVICE_DVIR",
]);

function inferLiabilityRegime(mode?: string | null, weightKg?: number | null): LiabilityRegime {
  const m = (mode ?? "ROAD").trim().toUpperCase();
  if (m === "SEA") return "COGSA";
  if (m === "AIR") return "MONTREAL_MC99";
  return (weightKg ?? 0) >= 5000 ? "CARMACK_FTL" : "CARMACK_LTL";
}

/**
 * Pure, deterministic Exception Detection & Resolution triage engine.
 * Separates low-risk exceptions AI can resolve autonomously under workspace policy
 * from high-impact safety/regulatory/financial exceptions requiring human approval.
 */
export function triageException(input: ExceptionTriageInput): ExceptionTriageResult {
  const kind = input.kind.trim().toUpperCase();
  const severity = input.severity.trim().toUpperCase();
  const sector = input.primarySector?.trim().toUpperCase() ?? "";
  const isColdChain = sector === "COLD_CHAIN_WMS";

  const recoveryCost =
    typeof input.estimatedRecoveryCostMinor === "number" &&
    Number.isFinite(input.estimatedRecoveryCostMinor)
      ? input.estimatedRecoveryCostMinor
      : 0;
  const spendCap =
    typeof input.maxAutoSpendMinor === "number" &&
    Number.isFinite(input.maxAutoSpendMinor) &&
    input.maxAutoSpendMinor > 0
      ? input.maxAutoSpendMinor
      : Number.POSITIVE_INFINITY;

  const isDamageOrLoss =
    kind.includes("DAMAGE") || kind.includes("LOSS") || kind.includes("CLAIM");
  const liabilityEstimate: LiabilityEstimate | null = isDamageOrLoss
    ? estimateCargoLiabilityCap({
        regime: inferLiabilityRegime(input.mode, input.weightKg),
        weightKg: input.weightKg ?? 250,
        packages: input.packages ?? 1,
        claimedUsd: input.claimedUsd ?? 0,
      })
    : null;

  // Determine hard escalation conditions
  const overSpendCap = recoveryCost > spendCap;
  const isCritical = severity === "CRITICAL";
  const isAlwaysEscalateKind =
    ALWAYS_ESCALATE_KINDS.has(kind) ||
    kind.includes("TEMP") ||
    kind.includes("EXCURSION") ||
    kind.includes("FRAUD") ||
    kind.includes("CUSTOMS") ||
    isDamageOrLoss;
  const isColdChainDelayRisk =
    isColdChain && (kind === "SILENT_CARRIER" || kind === "DEADLINE_RISK" || kind === "ETA_DRIFT");

  if (isCritical || isAlwaysEscalateKind || overSpendCap || isColdChainDelayRisk) {
    let escalationReason = `High-impact ${kind} exception (${severity}) requires human approval.`;
    let playbookSteps: string[] = [
      "Freeze downstream autonomous transitions on this shipment.",
      "Notify operations supervisor / approver with full root-cause evidence.",
      "Await human sign-off before re-dispatch or financial settlement.",
    ];
    let targetSpecialistAgent: CoreAgentId = "human-escalation";

    if (kind.includes("TEMP") || kind.includes("EXCURSION") || isColdChainDelayRisk) {
      escalationReason = `Cold-chain thermal risk (${kind}) requires immediate QA/supervisor intervention to prevent cargo spoilage.`;
      playbookSteps = [
        "Alert cold-chain QA supervisor and quarantine affected reefer lot.",
        "Trigger immediate Voice Agent check-call to driver to verify reefer setpoint and compressor status.",
        "Preserve IoT temperature telemetry log for regulatory/customer audit.",
      ];
    } else if (isDamageOrLoss && liabilityEstimate) {
      escalationReason = `Cargo claim/damage (${kind}) requires human adjuster review (statutory cap: $${liabilityEstimate.statutoryCapUsd.toLocaleString("en-US")} under ${liabilityEstimate.regimeName}).`;
      playbookSteps = [
        "Preserve signed ePOD, damage photos, and BOL itemization immediately.",
        `File formal carrier notice within statutory window (${liabilityEstimate.noticeDeadline}).`,
        "Route claim dossier to Financial Management & supervisor for settlement approval.",
      ];
    } else if (kind.includes("CUSTOMS")) {
      escalationReason = `Customs hold (${kind}) requires licensed broker/human document submission.`;
      playbookSteps = [
        "Audit Commercial Invoice, Packing List, HS Codes, and Incoterms for discrepancies.",
        "Escalate to customs broker / compliance officer to release hold.",
        "Notify customer of revised clearance ETA.",
      ];
    } else if (overSpendCap) {
      escalationReason = `Estimated recovery cost (${(recoveryCost / 100).toLocaleString("en-US")}) exceeds workspace autonomous spend cap (${(spendCap / 100).toLocaleString("en-US")}).`;
      targetSpecialistAgent = "human-escalation";
    } else if (kind === "HANDLING_COMPLIANCE_BLOCK" || kind === "SCOPE_MISMATCH") {
      escalationReason = `Business capability/compliance block (${kind}) cannot be overridden autonomously.`;
      playbookSteps = [
        "Review workspace certifications, allowed transport modes, and warehouse handling flags.",
        "Approve compliant alternate carrier/warehouse or decline out-of-scope request.",
      ];
    }

    return {
      kind,
      severity,
      autonomyDecision: "ESCALATE_HUMAN",
      requiresHumanApproval: true,
      targetSpecialistAgent,
      escalationReason,
      playbookSteps,
      liabilityEstimate,
    };
  }

  // Low-to-medium risk exceptions eligible for autonomous specialist resolution
  if (kind === "SILENT_CARRIER") {
    return {
      kind,
      severity,
      autonomyDecision: "AUTONOMOUS_RESOLVE",
      requiresHumanApproval: false,
      targetSpecialistAgent: "voice-agent",
      escalationReason: null,
      playbookSteps: [
        "Trigger automated Voice Agent / SMS check-call to driver or carrier dispatch.",
        "Reconcile fresh GPS coordinates and update live ETA.",
      ],
      liabilityEstimate: null,
    };
  }

  if (kind === "DEADLINE_RISK" || kind === "ETA_DRIFT" || kind === "DELAY") {
    return {
      kind,
      severity,
      autonomyDecision: "AUTONOMOUS_RESOLVE",
      requiresHumanApproval: false,
      targetSpecialistAgent: "route-optimization",
      escalationReason: null,
      playbookSteps: [
        "Re-evaluate faster allowed transport modes or express carrier options within spend cap.",
        "Send proactive ETA update to customer via Customer Communication Agent.",
      ],
      liabilityEstimate: null,
    };
  }

  if (kind === "WEIGHT_VARIANCE") {
    return {
      kind,
      severity,
      autonomyDecision: "AUTONOMOUS_RESOLVE",
      requiresHumanApproval: false,
      targetSpecialistAgent: "financial-management",
      escalationReason: null,
      playbookSteps: [
        "Recalculate chargeable freight weight using verified warehouse scale weight.",
        "Sync updated rate and invoice line item via Financial Management Agent.",
      ],
      liabilityEstimate: null,
    };
  }

  if (kind === "ALLOCATION_SHORT" || kind === "STALLED_BOOKING") {
    return {
      kind,
      severity,
      autonomyDecision: "AUTONOMOUS_RESOLVE",
      requiresHumanApproval: false,
      targetSpecialistAgent: "warehouse-coordination",
      escalationReason: null,
      playbookSteps: [
        "Check alternate compliant warehouses for split-fulfillment stock or expedite dock handover.",
        "Alert warehouse dispatcher if pickup remains stalled past SLA window.",
      ],
      liabilityEstimate: null,
    };
  }

  return {
    kind,
    severity,
    autonomyDecision: "AUTONOMOUS_RESOLVE",
    requiresHumanApproval: false,
    targetSpecialistAgent: "customer-communication",
    escalationReason: null,
    playbookSteps: [
      "Log structured root-cause note on shipment timeline.",
      "Send proactive status update to affected stakeholders and monitor next milestone.",
    ],
    liabilityEstimate: null,
  };
}
