export type ShipmentLifecycleState =
  | "DRAFT"
  | "NEEDS_INFO"
  | "VALIDATED"
  | "ALLOCATED"
  | "PLANNED"
  | "SOURCING"
  | "AWAITING_APPROVAL"
  | "BOOKED"
  | "IN_TRANSIT"
  | "DELIVERED"
  | "CLOSED"
  | "EXCEPTION"
  | "CANCELLED";

const LEGAL_TRANSITIONS: Record<ShipmentLifecycleState, ReadonlySet<ShipmentLifecycleState>> = {
  DRAFT: new Set(["VALIDATED", "NEEDS_INFO", "EXCEPTION", "CANCELLED"]),
  NEEDS_INFO: new Set(["VALIDATED", "EXCEPTION", "CANCELLED"]),
  VALIDATED: new Set(["ALLOCATED", "PLANNED", "EXCEPTION", "CANCELLED"]),
  ALLOCATED: new Set(["PLANNED", "EXCEPTION", "CANCELLED"]),
  PLANNED: new Set(["SOURCING", "AWAITING_APPROVAL", "BOOKED", "EXCEPTION", "CANCELLED"]),
  SOURCING: new Set(["AWAITING_APPROVAL", "BOOKED", "EXCEPTION", "CANCELLED"]),
  AWAITING_APPROVAL: new Set(["BOOKED", "SOURCING", "EXCEPTION", "CANCELLED"]),
  BOOKED: new Set(["IN_TRANSIT", "EXCEPTION", "CANCELLED"]),
  IN_TRANSIT: new Set(["DELIVERED", "EXCEPTION"]),
  DELIVERED: new Set(["CLOSED", "EXCEPTION"]),
  CLOSED: new Set([]),
  EXCEPTION: new Set([
    "NEEDS_INFO",
    "VALIDATED",
    "ALLOCATED",
    "PLANNED",
    "SOURCING",
    "AWAITING_APPROVAL",
    "BOOKED",
    "IN_TRANSIT",
    "DELIVERED",
    "CANCELLED",
  ]),
  CANCELLED: new Set([]),
};

export interface ShipmentDocumentSignal {
  kind: string;
  verified: boolean;
}

export interface ShipmentCustomsSignal {
  state: string; // e.g. DRAFT, SUBMITTED, CLEARED, HELD, REJECTED
}

export interface ShipmentExceptionSignal {
  kind: string;
  severity: string; // LOW, MEDIUM, HIGH, CRITICAL
  state: string; // OPEN, RESOLVED, etc.
}

export interface ShipmentCutoffSignal {
  kind: string; // DOC_CUTOFF, ISF_10_2, VGM_CUTOFF, PORT_INGATE
  dueAt: string;
  completed?: boolean;
}

export interface ShipmentGateContext {
  currentState: ShipmentLifecycleState;
  primarySector?: string | null;
  customsRequired?: boolean;
  documents?: ShipmentDocumentSignal[];
  customs?: ShipmentCustomsSignal[];
  exceptions?: ShipmentExceptionSignal[];
  cutoffs?: ShipmentCutoffSignal[];
  nowMs?: number;
}

export interface TransitionEvaluation {
  allowed: boolean;
  fromState: ShipmentLifecycleState;
  toState: ShipmentLifecycleState;
  blockingReasons: string[];
  warnings: string[];
  requiredDocuments: string[];
  missingDocuments: string[];
}

export function getRequiredClosingDocumentsForSector(
  primarySector?: string | null,
  customsRequired = false,
): string[] {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  if (sector === "GLOBAL_FORWARDER_MARITIME" || customsRequired) {
    return ["BOL_OR_AWB", "COMMERCIAL_INVOICE", "CUSTOMS_DECLARATION", "POD"];
  }
  if (sector === "REGIONAL_LAST_MILE" || sector === "INTEGRATED_PARCEL_DEDICATED") {
    return ["POD"];
  }
  if (sector === "ECOMMERCE_FULFILLMENT_3PL") {
    return ["PACKING_LIST", "POD"];
  }
  // FTL, LTL, Drayage, Cold Chain, Freight Brokerage
  return ["BOL", "POD"];
}

function hasVerifiedDocKind(docs: ShipmentDocumentSignal[], expected: string): boolean {
  const normalized = docs.filter((d) => d.verified).map((d) => d.kind.trim().toUpperCase());
  if (expected === "BOL_OR_AWB") {
    return normalized.some((k) => k === "BOL" || k === "EBOL" || k === "AWB" || k === "WAYBILL");
  }
  if (expected === "BOL") {
    return normalized.some((k) => k === "BOL" || k === "EBOL" || k === "WAYBILL");
  }
  if (expected === "POD") {
    return normalized.some((k) => k === "POD" || k === "EPOD" || k === "PROOF_OF_DELIVERY");
  }
  return normalized.includes(expected);
}

/**
 * Evaluates whether a shipment can legally and safely transition from `currentState` to `targetState`,
 * enforcing state machine legality, customs clearance, verified POD, unresolved HIGH/CRITICAL exceptions,
 * cold-chain excursions, and 4-hour port/documentation cutoffs.
 */
export function evaluateShipmentTransition(
  ctx: ShipmentGateContext,
  targetState: ShipmentLifecycleState,
): TransitionEvaluation {
  const nowMs = typeof ctx.nowMs === "number" && Number.isFinite(ctx.nowMs) ? ctx.nowMs : Date.now();
  const docs = ctx.documents ?? [];
  const customs = ctx.customs ?? [];
  const exceptions = ctx.exceptions ?? [];
  const cutoffs = ctx.cutoffs ?? [];
  const sector = ctx.primarySector?.trim().toUpperCase() ?? "";
  const customsRequired = Boolean(ctx.customsRequired || sector === "GLOBAL_FORWARDER_MARITIME");

  const requiredDocuments = getRequiredClosingDocumentsForSector(sector, customsRequired);
  const missingDocuments = requiredDocuments.filter((req) => !hasVerifiedDocKind(docs, req));

  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  // 1. Legal state transition check
  if (ctx.currentState !== targetState) {
    const allowedTargets = LEGAL_TRANSITIONS[ctx.currentState];
    if (!allowedTargets || !allowedTargets.has(targetState)) {
      blockingReasons.push(
        `Illegal lifecycle transition: cannot move directly from ${ctx.currentState} to ${targetState}.`,
      );
    }
  }

  // 2. Active 4-hour port/doc cutoffs before dispatch (BOOKED -> IN_TRANSIT)
  if (targetState === "IN_TRANSIT") {
    for (const c of cutoffs) {
      if (c.completed) continue;
      const dueMs = Date.parse(c.dueAt);
      if (!Number.isFinite(dueMs)) continue;
      const hoursLeft = (dueMs - nowMs) / 3_600_000;
      if (hoursLeft < 0) {
        blockingReasons.push(
          `OVERDUE_CUTOFF: ${c.kind} expired ${Math.abs(Math.round(hoursLeft))}h ago — resolve before dispatch.`,
        );
      } else if (hoursLeft <= 4) {
        warnings.push(
          `CRITICAL_CUTOFF: ${c.kind} due in ${hoursLeft.toFixed(1)}h (< 4h window).`,
        );
      }
    }
  }

  // 3. Customs clearance gate for cross-border delivery or closing
  if (customsRequired && (targetState === "DELIVERED" || targetState === "CLOSED")) {
    const held = customs.find((c) => {
      const st = c.state.trim().toUpperCase();
      return st === "HELD" || st === "REJECTED" || st === "INSPECTION";
    });
    const cleared = customs.some((c) => c.state.trim().toUpperCase() === "CLEARED");
    if (held) {
      blockingReasons.push(
        `CUSTOMS_HOLD: Cannot move cross-border shipment to ${targetState} while customs declaration is ${held.state.toUpperCase()}.`,
      );
    } else if (customs.length === 0 || !cleared) {
      blockingReasons.push(
        `CUSTOMS_UNCLEARED: Cross-border shipment requires a CLEARED customs declaration before ${targetState}.`,
      );
    }
  }

  // 4. Close gate (DELIVERED -> CLOSED): verified POD + zero open HIGH/CRITICAL exceptions + cold-chain check
  if (targetState === "CLOSED") {
    if (!hasVerifiedDocKind(docs, "POD")) {
      blockingReasons.push(
        "POD_REQUIRED: Cannot close shipment without a verified Proof of Delivery (ePOD / POD).",
      );
    }
    const openSevere = exceptions.filter((e) => {
      const st = e.state.trim().toUpperCase();
      const sev = e.severity.trim().toUpperCase();
      return st !== "RESOLVED" && st !== "CLOSED" && (sev === "HIGH" || sev === "CRITICAL");
    });
    if (openSevere.length > 0) {
      blockingReasons.push(
        `OPEN_SEVERE_EXCEPTIONS: ${openSevere.length} unresolved HIGH/CRITICAL exception(s) (${openSevere.map((e) => e.kind).join(", ")}) must be resolved before closing.`,
      );
    }
    if (sector === "COLD_CHAIN_WMS") {
      const openTemp = exceptions.find((e) => {
        const st = e.state.trim().toUpperCase();
        const k = e.kind.trim().toUpperCase();
        return st !== "RESOLVED" && st !== "CLOSED" && (k.includes("TEMP") || k.includes("COLD") || k.includes("EXCURSION"));
      });
      if (openTemp) {
        blockingReasons.push(
          `COLD_CHAIN_EXCURSION_OPEN: Unresolved temperature excursion (${openTemp.kind}) blocks cold-chain shipment closure.`,
        );
      }
    }
    if (missingDocuments.length > 0 && hasVerifiedDocKind(docs, "POD")) {
      warnings.push(
        `Recommended sector closing documents not yet verified: ${missingDocuments.join(", ")}.`,
      );
    }
  }

  return {
    allowed: blockingReasons.length === 0,
    fromState: ctx.currentState,
    toState: targetState,
    blockingReasons,
    warnings,
    requiredDocuments,
    missingDocuments,
  };
}

export interface ShipmentReadinessAudit {
  reference: string;
  state: string;
  nextMilestone: ShipmentLifecycleState | null;
  readyForNextMilestone: boolean;
  blockingReasons: string[];
  warnings: string[];
  missingDocuments: string[];
}

const NEXT_HAPPY_PATH: Partial<Record<ShipmentLifecycleState, ShipmentLifecycleState>> = {
  DRAFT: "VALIDATED",
  VALIDATED: "ALLOCATED",
  ALLOCATED: "PLANNED",
  PLANNED: "BOOKED",
  SOURCING: "BOOKED",
  AWAITING_APPROVAL: "BOOKED",
  BOOKED: "IN_TRANSIT",
  IN_TRANSIT: "DELIVERED",
  DELIVERED: "CLOSED",
};

/** Audits a shipment's readiness for its next lifecycle milestone. */
export function auditShipmentReadiness(
  reference: string,
  ctx: ShipmentGateContext,
): ShipmentReadinessAudit {
  const nextMilestone = NEXT_HAPPY_PATH[ctx.currentState] ?? null;
  if (!nextMilestone) {
    return {
      reference,
      state: ctx.currentState,
      nextMilestone: null,
      readyForNextMilestone: true,
      blockingReasons: [],
      warnings: [],
      missingDocuments: [],
    };
  }
  const evalRes = evaluateShipmentTransition(ctx, nextMilestone);
  return {
    reference,
    state: ctx.currentState,
    nextMilestone,
    readyForNextMilestone: evalRes.allowed,
    blockingReasons: evalRes.blockingReasons,
    warnings: evalRes.warnings,
    missingDocuments: evalRes.missingDocuments,
  };
}
