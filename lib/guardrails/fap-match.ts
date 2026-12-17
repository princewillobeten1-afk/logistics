import { queryAs } from "@/lib/db";
import { computeFapVariance } from "@/lib/finance/store";

export type ThreeWayMatchStatus =
  | "PENDING"
  | "MATCHED"
  | "VARIANCE"
  | "MISSING_POD"
  | "DUPLICATE"
  | "OVERRIDE_APPROVED";

export interface ThreeWayMatchResult {
  matchStatus: ThreeWayMatchStatus;
  rateVerified: boolean;
  bolVerified: boolean;
  podVerified: boolean;
  isDuplicate: boolean;
  varianceMinor: number | null;
  variancePct: number | null;
  holdReason: string | null;
}

export function evaluateThreeWayMatch(input: {
  billedMinor: number;
  expectedMinor: number | null | undefined;
  hasPod: boolean;
  hasBol: boolean;
  isDuplicate: boolean;
  tolerancePct?: number;
}): ThreeWayMatchResult {
  const fap = computeFapVariance(input.billedMinor, input.expectedMinor, input.tolerancePct ?? 5);
  const rateVerified = !fap.flagged;

  if (input.isDuplicate) {
    return {
      matchStatus: "DUPLICATE",
      rateVerified,
      bolVerified: input.hasBol,
      podVerified: input.hasPod,
      isDuplicate: true,
      varianceMinor: fap.varianceMinor,
      variancePct: fap.variancePct,
      holdReason: "Possible duplicate carrier bill (matching invoice number or shipment & amount).",
    };
  }
  if (!rateVerified) {
    return {
      matchStatus: "VARIANCE",
      rateVerified: false,
      bolVerified: input.hasBol,
      podVerified: input.hasPod,
      isDuplicate: false,
      varianceMinor: fap.varianceMinor,
      variancePct: fap.variancePct,
      holdReason: `Billed amount exceeds expected rate by ${fap.variancePct ?? 0}% (>${input.tolerancePct ?? 5}% tolerance).`,
    };
  }
  if (!input.hasPod) {
    return {
      matchStatus: "MISSING_POD",
      rateVerified: true,
      bolVerified: input.hasBol,
      podVerified: false,
      isDuplicate: false,
      varianceMinor: fap.varianceMinor,
      variancePct: fap.variancePct,
      holdReason: "Missing signed Proof of Delivery (POD) on linked shipment.",
    };
  }
  return {
    matchStatus: "MATCHED",
    rateVerified: true,
    bolVerified: input.hasBol,
    podVerified: true,
    isDuplicate: false,
    varianceMinor: fap.varianceMinor,
    variancePct: fap.variancePct,
    holdReason: null,
  };
}

export function canReleasePayablePayout(input: {
  direction: string;
  matchStatus: string;
  carrierBankLockedUntil?: string | null;
  carrierRiskScore?: number;
  hasOverride?: boolean;
}): { allowed: boolean; reason: string | null } {
  if (input.direction !== "PAYABLE") return { allowed: true, reason: null };
  if (input.hasOverride) return { allowed: true, reason: null };

  if (input.carrierBankLockedUntil && new Date(input.carrierBankLockedUntil).getTime() > Date.now()) {
    return {
      allowed: false,
      reason: `Carrier payout is frozen until ${new Date(input.carrierBankLockedUntil).toLocaleString()} due to a recent bank-account change (anti-fraud cooling-off lock).`,
    };
  }
  if ((input.carrierRiskScore ?? 0) >= 75) {
    return {
      allowed: false,
      reason: `Carrier fraud risk score is ${input.carrierRiskScore}/100 (critical). Approver override required.`,
    };
  }
  if (input.matchStatus === "MATCHED" || input.matchStatus === "OVERRIDE_APPROVED") {
    return { allowed: true, reason: null };
  }
  return {
    allowed: false,
    reason: `3-way FAP match is ${input.matchStatus.replace(/_/g, " ")}. Run 3-way audit (rate + POD) or submit an Approver override before releasing cash.`,
  };
}

export async function runThreeWayMatchForInvoice(
  orgId: string,
  invoiceId: string,
): Promise<ThreeWayMatchResult> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, direction, shipment_id, carrier_id, number, amount_minor, expected_minor
       FROM public.invoices WHERE id = $1 LIMIT 1`,
    [invoiceId],
  );
  if (rows.length === 0) throw new Error("Invoice not found.");
  const inv = rows[0];
  const shipmentId = inv.shipment_id ? String(inv.shipment_id) : null;
  const amountMinor = Number(inv.amount_minor ?? 0);
  const expectedMinor =
    inv.expected_minor === null || inv.expected_minor === undefined ? null : Number(inv.expected_minor);

  // Check duplicate: same shipment + amount + direction OR same carrier + number
  const dupRows = await queryAs<{ c: string }>(
    orgId,
    `SELECT COUNT(*)::text AS c FROM public.invoices
      WHERE id <> $1
        AND state <> 'VOID'
        AND direction = $2
        AND (
          ($3::uuid IS NOT NULL AND shipment_id = $3::uuid AND amount_minor = $4)
          OR ($5::uuid IS NOT NULL AND $6::text IS NOT NULL AND carrier_id = $5::uuid AND UPPER(number) = UPPER($6::text))
        )`,
    [invoiceId, String(inv.direction), shipmentId, amountMinor, inv.carrier_id || null, inv.number || null],
  );
  const isDuplicate = Number(dupRows[0]?.c ?? 0) > 0;

  let hasPod = false;
  let hasBol = false;
  let resolvedExpected = expectedMinor;

  if (shipmentId) {
    const docRows = await queryAs<{ kind: string }>(
      orgId,
      `SELECT DISTINCT kind FROM public.documents WHERE shipment_id = $1`,
      [shipmentId],
    );
    const kinds = new Set(docRows.map((d) => String(d.kind).toUpperCase()));
    hasPod = kinds.has("POD") || kinds.has("SIGNATURE");
    hasBol = kinds.has("BOL") || kinds.has("SEA_WAYBILL") || kinds.has("AWB") || kinds.has("RAIL_WAYBILL");

    // Also count shipment DELIVERED/POD_VERIFIED with a delivery_attempts record as POD verified
    if (!hasPod) {
      const att = await queryAs<{ c: string }>(
        orgId,
        `SELECT COUNT(*)::text AS c FROM public.delivery_attempts WHERE shipment_id = $1 AND outcome = 'DELIVERED'`,
        [shipmentId],
      );
      if (Number(att[0]?.c ?? 0) > 0) hasPod = true;
    }

    if (resolvedExpected === null) {
      const qRows = await queryAs<{ total_minor: number }>(
        orgId,
        `SELECT total_minor FROM public.quotes WHERE shipment_id = $1 AND status = 'ACCEPTED' ORDER BY created_at DESC LIMIT 1`,
        [shipmentId],
      ).catch(() => []);
      if (qRows[0]?.total_minor) resolvedExpected = Number(qRows[0].total_minor);
    }
  } else {
    // No shipment linked: treat POD as satisfied only if receivable
    hasPod = String(inv.direction) !== "PAYABLE";
  }

  const result = evaluateThreeWayMatch({
    billedMinor: amountMinor,
    expectedMinor: resolvedExpected,
    hasPod,
    hasBol,
    isDuplicate,
  });

  await queryAs(
    orgId,
    `UPDATE public.invoices
        SET match_status = $2,
            rate_verified = $3,
            bol_verified = $4,
            pod_verified = $5,
            expected_minor = COALESCE($6, expected_minor),
            variance_minor = $7,
            payout_hold_reason = $8,
            state = CASE WHEN direction = 'PAYABLE' AND $2 IN ('VARIANCE','DUPLICATE') AND state NOT IN ('PAID','VOID') THEN 'DISPUTED' ELSE state END
      WHERE id = $1`,
    [
      invoiceId,
      result.matchStatus,
      result.rateVerified,
      result.bolVerified,
      result.podVerified,
      resolvedExpected,
      result.varianceMinor,
      result.holdReason,
    ],
  );

  return result;
}
