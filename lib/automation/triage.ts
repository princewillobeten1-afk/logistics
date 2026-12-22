export type DeadWorkAction = "SAFE_AUTO_RETRY" | "FIX_CREDENTIALS" | "ESCALATE_MANUAL";

export interface DeadWorkSignal {
  id: string;
  kind: string;
  attempts?: number | null;
  last_error?: string | null;
  reference?: string | null;
}

export interface TriagedDeadWork {
  id: string;
  kind: string;
  reference: string | null;
  action: DeadWorkAction;
  reason: string;
  recommendedStep: string;
}

export interface ConnectorSignal {
  name: string;
  provider: string;
  status: string;
  last_error?: string | null;
}

export interface PipelineHealthSummary {
  totalDeadWork: number;
  safeAutoRetryCount: number;
  fixCredentialsCount: number;
  escalateManualCount: number;
  unverifiedDocumentsCount: number;
  heldCustomsCount: number;
  failingConnectorsCount: number;
  failingConnectors: Array<{ name: string; provider: string; error: string | null }>;
}

const AUTH_ERROR_RE =
  /\b(401|403|unauthorized|forbidden|invalid[_\s-]?token|expired[_\s-]?token|api[_\s-]?key|auth[_\s-]?fail|credential)\b/i;
const TRANSIENT_ERROR_RE =
  /\b(429|500|502|503|504|timeout|timed out|econnreset|etimedout|eai_again|rate[_\s-]?limit|temporar|network|socket hang up)\b/i;

/**
 * Classifies failed/dead-letter background jobs into SAFE_AUTO_RETRY,
 * FIX_CREDENTIALS, or ESCALATE_MANUAL so auth failures are never blindly retried.
 */
export function triageDeadWorkItems(items: DeadWorkSignal[]): TriagedDeadWork[] {
  return items.map((item) => {
    const err = (item.last_error ?? "").trim();
    const attempts = Number(item.attempts ?? 0);

    if (AUTH_ERROR_RE.test(err)) {
      return {
        id: item.id,
        kind: item.kind,
        reference: item.reference ?? null,
        action: "FIX_CREDENTIALS",
        reason: `Authentication/permission error detected (${err.slice(0, 120)}).`,
        recommendedStep: "Do NOT auto-retry; rotate or reconnect credentials in Settings → Integrations first.",
      };
    }

    if (TRANSIENT_ERROR_RE.test(err) && attempts < 8) {
      return {
        id: item.id,
        kind: item.kind,
        reference: item.reference ?? null,
        action: "SAFE_AUTO_RETRY",
        reason: `Transient upstream/network error (${err.slice(0, 120)}).`,
        recommendedStep: "Safe to requeue with exponential backoff.",
      };
    }

    return {
      id: item.id,
      kind: item.kind,
      reference: item.reference ?? null,
      action: "ESCALATE_MANUAL",
      reason: err
        ? `Permanent/data error or retry budget exhausted (${attempts} attempts): ${err.slice(0, 120)}`
        : "Job dead-lettered without transient error signature.",
      recommendedStep: "Inspect job payload and resolve data/schema mismatch before re-running.",
    };
  });
}

/**
 * Summarizes end-to-end automation pipeline health across DLQ, unverified docs,
 * held customs declarations, and connected external integrations.
 */
export function summarizePipelineHealth(input: {
  triagedDeadWork: TriagedDeadWork[];
  unverifiedDocumentsCount: number;
  heldCustomsCount: number;
  connectors: ConnectorSignal[];
}): PipelineHealthSummary {
  const failing = input.connectors.filter((c) => {
    const st = c.status.trim().toUpperCase();
    return st === "ERROR" || st === "FAILED" || Boolean(c.last_error?.trim());
  });

  return {
    totalDeadWork: input.triagedDeadWork.length,
    safeAutoRetryCount: input.triagedDeadWork.filter((w) => w.action === "SAFE_AUTO_RETRY").length,
    fixCredentialsCount: input.triagedDeadWork.filter((w) => w.action === "FIX_CREDENTIALS").length,
    escalateManualCount: input.triagedDeadWork.filter((w) => w.action === "ESCALATE_MANUAL").length,
    unverifiedDocumentsCount: input.unverifiedDocumentsCount,
    heldCustomsCount: input.heldCustomsCount,
    failingConnectorsCount: failing.length,
    failingConnectors: failing.map((c) => ({
      name: c.name,
      provider: c.provider,
      error: c.last_error ?? null,
    })),
  };
}
