export type ApprovalUrgency =
  | "ESCALATED_OVERDUE"
  | "EXPIRING_SOON"
  | "EXPIRED"
  | "NORMAL";

export interface PendingApprovalSignal {
  id: string;
  reference?: string | null;
  summary: string;
  amount_minor?: number | string | null;
  currency?: string | null;
  escalate_at?: string | Date | null;
  expires_at?: string | Date | null;
}

export interface PrioritizedApproval {
  id: string;
  reference: string | null;
  summary: string;
  urgency: ApprovalUrgency;
  hoursToExpiry: number | null;
  spendCapMultiple: number | null;
  targetRoles: string[];
  recommendedAction: string;
}

const URGENCY_RANK: Record<ApprovalUrgency, number> = {
  ESCALATED_OVERDUE: 0,
  EXPIRING_SOON: 1,
  EXPIRED: 2,
  NORMAL: 3,
};

function toMs(v?: string | Date | null): number | null {
  if (!v) return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(ms) ? ms : null;
}

function resolveTargetRoles(summary: string): string[] {
  const lower = summary.toLowerCase();
  if (lower.includes("fraud") || lower.includes("double-brokering") || lower.includes("revoked")) {
    return ["ADMIN"];
  }
  if (lower.includes("hazmat") || lower.includes("cold") || lower.includes("reefer") || lower.includes("temperature")) {
    return ["ADMIN", "DISPATCHER"];
  }
  return ["APPROVER", "ADMIN"];
}

/**
 * Classifies and sorts pending human approvals by SLA urgency, policy spend-cap multiple,
 * and workspace role routing.
 */
export function prioritizePendingApprovals(input: {
  approvals: PendingApprovalSignal[];
  maxAutoSpendMinor?: number | null;
  nowMs?: number;
}): PrioritizedApproval[] {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const cap =
    typeof input.maxAutoSpendMinor === "number" &&
    Number.isFinite(input.maxAutoSpendMinor) &&
    input.maxAutoSpendMinor > 0
      ? input.maxAutoSpendMinor
      : null;

  const items: PrioritizedApproval[] = input.approvals.map((a) => {
    const expMs = toMs(a.expires_at);
    const escMs = toMs(a.escalate_at);
    const hoursToExpiry =
      expMs !== null ? Math.round(((expMs - nowMs) / 3_600_000) * 10) / 10 : null;

    let urgency: ApprovalUrgency = "NORMAL";
    let recommendedAction = "Review policy evidence and approve or reject within SLA.";

    if (expMs !== null && expMs <= nowMs) {
      urgency = "EXPIRED";
      recommendedAction = "Approval window expired — refresh carrier quote and re-issue approval ticket.";
    } else if (escMs !== null && escMs <= nowMs) {
      urgency = "ESCALATED_OVERDUE";
      recommendedAction = "Past escalation SLA — page ADMIN / Approver immediately via Slack & email.";
    } else if (hoursToExpiry !== null && hoursToExpiry <= 2) {
      urgency = "EXPIRING_SOON";
      recommendedAction = `Expires in ${Math.max(0, hoursToExpiry)}h — prioritize immediate sign-off to avoid quote expiry.`;
    }

    const amount = Number(a.amount_minor ?? 0);
    const spendCapMultiple =
      cap && Number.isFinite(amount) && amount > 0
        ? Math.round((amount / cap) * 100) / 100
        : null;

    return {
      id: a.id,
      reference: a.reference ?? null,
      summary: a.summary,
      urgency,
      hoursToExpiry,
      spendCapMultiple,
      targetRoles: resolveTargetRoles(a.summary),
      recommendedAction,
    };
  });

  return items.sort((a, b) => {
    if (URGENCY_RANK[a.urgency] !== URGENCY_RANK[b.urgency]) {
      return URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    }
    const aExp = a.hoursToExpiry ?? Number.MAX_SAFE_INTEGER;
    const bExp = b.hoursToExpiry ?? Number.MAX_SAFE_INTEGER;
    return aExp - bExp;
  });
}
