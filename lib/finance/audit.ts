export type MarginHealthStatus = "HEALTHY" | "MARGIN_COMPRESSION" | "UNDERWATER_LOAD";

export interface ShipmentMarginInput {
  sellRevenueMinor: number;
  buyCostMinor: number;
  primarySector?: string | null;
}

export interface ShipmentMarginAssessment {
  sellRevenueMinor: number;
  buyCostMinor: number;
  grossProfitMinor: number;
  grossMarginPct: number;
  targetMinMarginPct: number;
  status: MarginHealthStatus;
  warning: string | null;
}

export function getSectorTargetMarginPct(primarySector?: string | null): number {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  if (sector === "ECOMMERCE_FULFILLMENT_3PL" || sector === "COLD_CHAIN_WMS") return 15;
  if (sector === "FREIGHT_BROKERAGE_3PL" || sector === "GLOBAL_FORWARDER_MARITIME") return 12;
  return 5;
}

/**
 * Evaluates per-shipment gross margin against the connected business's sector benchmark.
 */
export function evaluateShipmentMargin(
  input: ShipmentMarginInput,
): ShipmentMarginAssessment {
  const sell = Math.max(0, Math.round(input.sellRevenueMinor));
  const buy = Math.max(0, Math.round(input.buyCostMinor));
  const grossProfitMinor = sell - buy;
  const grossMarginPct =
    sell > 0 ? Math.round((grossProfitMinor / sell) * 1000) / 10 : buy > 0 ? -100 : 0;
  const targetMinMarginPct = getSectorTargetMarginPct(input.primarySector);

  if (grossProfitMinor < 0) {
    return {
      sellRevenueMinor: sell,
      buyCostMinor: buy,
      grossProfitMinor,
      grossMarginPct,
      targetMinMarginPct,
      status: "UNDERWATER_LOAD",
      warning: `UNDERWATER_LOAD: Carrier buy cost exceeds customer revenue by ${Math.abs(grossProfitMinor / 100).toFixed(2)} (${grossMarginPct}% GM).`,
    };
  }

  if (sell > 0 && grossMarginPct < targetMinMarginPct) {
    return {
      sellRevenueMinor: sell,
      buyCostMinor: buy,
      grossProfitMinor,
      grossMarginPct,
      targetMinMarginPct,
      status: "MARGIN_COMPRESSION",
      warning: `MARGIN_COMPRESSION: Gross margin ${grossMarginPct}% is below sector target (${targetMinMarginPct}%).`,
    };
  }

  return {
    sellRevenueMinor: sell,
    buyCostMinor: buy,
    grossProfitMinor,
    grossMarginPct,
    targetMinMarginPct,
    status: "HEALTHY",
    warning: null,
  };
}

export interface InvoiceAuditSignal {
  id: string;
  number: string;
  direction: string; // RECEIVABLE | PAYABLE
  state: string;
  amount_minor: number;
  currency: string;
  due_at?: string | null;
  fap_flagged?: boolean;
  match_status?: string | null;
}

export interface CodAuditSignal {
  reference: string;
  state: string;
  cod_amount_minor: number;
  cod_status: string; // PENDING | COLLECTED | REMITTED
  updated_at: string;
}

export interface FinancialHealthAudit {
  fapBlockedPayables: Array<{ number: string; reason: string; amount_minor: number; currency: string }>;
  overdueReceivables: Array<{ number: string; daysOverdue: number; amount_minor: number; currency: string }>;
  overdueCodRemittances: Array<{ reference: string; hoursUnremitted: number; cod_amount_minor: number }>;
  totalActionItems: number;
}

const BLOCKED_MATCH_STATUSES = new Set(["VARIANCE", "MISSING_POD", "DUPLICATE"]);

/**
 * Audits workspace invoices & COD shipments for 3-way FAP payout holds,
 * overdue AR receivables, and unremitted COD cash (> 48h post-delivery).
 */
export function auditFinancialHealth(input: {
  invoices: InvoiceAuditSignal[];
  codShipments: CodAuditSignal[];
  nowMs?: number;
}): FinancialHealthAudit {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();

  const fapBlockedPayables: FinancialHealthAudit["fapBlockedPayables"] = [];
  const overdueReceivables: FinancialHealthAudit["overdueReceivables"] = [];
  const overdueCodRemittances: FinancialHealthAudit["overdueCodRemittances"] = [];

  for (const inv of input.invoices) {
    const dir = inv.direction.trim().toUpperCase();
    const st = inv.state.trim().toUpperCase();
    const matchSt = (inv.match_status ?? "").trim().toUpperCase();

    if (
      dir === "PAYABLE" &&
      st !== "PAID" &&
      st !== "VOID" &&
      (inv.fap_flagged || BLOCKED_MATCH_STATUSES.has(matchSt) || st === "DISPUTED")
    ) {
      fapBlockedPayables.push({
        number: inv.number,
        reason: matchSt && BLOCKED_MATCH_STATUSES.has(matchSt)
          ? `3-way FAP hold (${matchSt})`
          : st === "DISPUTED"
            ? "Disputed carrier bill"
            : "FAP variance flagged (>5%)",
        amount_minor: inv.amount_minor,
        currency: inv.currency,
      });
    }

    if (dir === "RECEIVABLE" && st !== "PAID" && st !== "VOID" && inv.due_at) {
      const dueMs = Date.parse(inv.due_at);
      if (Number.isFinite(dueMs) && dueMs < nowMs) {
        const daysOverdue = Math.max(1, Math.floor((nowMs - dueMs) / 86_400_000));
        overdueReceivables.push({
          number: inv.number,
          daysOverdue,
          amount_minor: inv.amount_minor,
          currency: inv.currency,
        });
      }
    }
  }

  for (const cod of input.codShipments) {
    const shipState = cod.state.trim().toUpperCase();
    const codState = cod.cod_status.trim().toUpperCase();
    if (
      (shipState === "DELIVERED" || shipState === "CLOSED") &&
      codState !== "REMITTED" &&
      cod.cod_amount_minor > 0
    ) {
      const updatedMs = Date.parse(cod.updated_at);
      if (Number.isFinite(updatedMs)) {
        const hoursUnremitted = Math.round(((nowMs - updatedMs) / 3_600_000) * 10) / 10;
        if (hoursUnremitted > 48) {
          overdueCodRemittances.push({
            reference: cod.reference,
            hoursUnremitted,
            cod_amount_minor: cod.cod_amount_minor,
          });
        }
      }
    }
  }

  return {
    fapBlockedPayables,
    overdueReceivables,
    overdueCodRemittances,
    totalActionItems:
      fapBlockedPayables.length + overdueReceivables.length + overdueCodRemittances.length,
  };
}
