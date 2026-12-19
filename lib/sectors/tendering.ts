import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type TenderMode = "WATERFALL" | "BROADCAST" | "SPOT";
export type TenderStatus =
  | "QUEUED"
  | "OFFERED"
  | "ACCEPTED"
  | "DECLINED"
  | "EXPIRED"
  | "CANCELLED";

export interface LoadTenderRecord {
  id: string;
  shipment_id: string | null;
  shipment_ref: string;
  carrier_id: string | null;
  carrier_code: string;
  carrier_name: string;
  tender_mode: TenderMode;
  rank_order: number;
  offered_amount_minor: number;
  currency: string;
  status: TenderStatus;
  rate_con_number: string | null;
  expires_at: string | null;
  responded_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface TenderCandidate {
  carrierId?: string | null;
  carrierCode: string;
  carrierName: string;
  offeredAmountMinor: number;
  currency?: string;
}

export function buildRateConfirmationNumber(shipmentRef: string): string {
  const cleanRef = shipmentRef.replace(/[^A-Z0-9]/gi, "").slice(-8).toUpperCase();
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `RC-${cleanRef}-${suffix}`;
}

/**
 * Pure deterministic waterfall/broadcast planner (safe for unit tests without DB).
 */
export function buildTenderSequence(params: {
  shipmentRef: string;
  mode: TenderMode;
  candidates: TenderCandidate[];
  timeoutMinutes?: number;
  now?: Date;
}): Array<{
  rankOrder: number;
  carrierCode: string;
  carrierName: string;
  offeredAmountMinor: number;
  currency: string;
  initialStatus: TenderStatus;
  expiresAt: string | null;
}> {
  const now = params.now ?? new Date();
  const timeoutMs = Math.max(15, params.timeoutMinutes ?? 60) * 60_000;
  return params.candidates.map((c, idx) => {
    const isActiveNow = params.mode === "BROADCAST" || idx === 0;
    return {
      rankOrder: idx + 1,
      carrierCode: c.carrierCode.trim().toUpperCase(),
      carrierName: c.carrierName.trim(),
      offeredAmountMinor: Math.max(0, Math.round(c.offeredAmountMinor)),
      currency: (c.currency ?? "USD").toUpperCase().slice(0, 3),
      initialStatus: isActiveNow ? "OFFERED" : "QUEUED",
      expiresAt: isActiveNow ? new Date(now.getTime() + timeoutMs).toISOString() : null,
    };
  });
}

export async function createLoadTenderCascade(
  orgId: string,
  params: {
    shipmentId?: string | null;
    shipmentRef: string;
    mode: TenderMode;
    candidates: TenderCandidate[];
    timeoutMinutes?: number;
    notes?: string;
  },
): Promise<LoadTenderRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "createLoadTenderCascade");
  if (!params.candidates.length) {
    throw new Error("At least one carrier candidate is required to create a load tender.");
  }
  const planned = buildTenderSequence(params);
  const created: LoadTenderRecord[] = [];

  for (let i = 0; i < planned.length; i++) {
    const step = planned[i];
    const cand = params.candidates[i];
    const rows = await queryAs<LoadTenderRecord>(
      verifiedOrgId,
      `INSERT INTO load_tenders (
         org_id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
         tender_mode, rank_order, offered_amount_minor, currency, status, expires_at, notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
                 tender_mode, rank_order, offered_amount_minor::int, currency, status,
                 rate_con_number, expires_at, responded_at, notes, created_at`,
      [
        verifiedOrgId,
        params.shipmentId ?? null,
        params.shipmentRef.trim(),
        cand.carrierId ?? null,
        step.carrierCode,
        step.carrierName,
        params.mode,
        step.rankOrder,
        step.offeredAmountMinor,
        step.currency,
        step.initialStatus,
        step.expiresAt,
        params.notes ?? null,
      ],
    );
    if (rows[0]) created.push(rows[0]);
  }
  return created;
}

export async function respondToLoadTender(
  orgId: string,
  params: {
    tenderId: string;
    action: "ACCEPT" | "DECLINE";
    notes?: string;
    timeoutMinutes?: number;
  },
): Promise<{
  updated: LoadTenderRecord;
  cascadedNext: LoadTenderRecord | null;
}> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "respondToLoadTender");
  const existingRows = await queryAs<LoadTenderRecord>(
    verifiedOrgId,
    `SELECT id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
            tender_mode, rank_order, offered_amount_minor::int, currency, status,
            rate_con_number, expires_at, responded_at, notes, created_at
       FROM load_tenders
      WHERE id = $1
      LIMIT 1`,
    [params.tenderId],
  );
  const current = existingRows[0];
  if (!current) {
    throw new Error("Load tender not found.");
  }

  if (params.action === "ACCEPT") {
    const rateCon = buildRateConfirmationNumber(current.shipment_ref);
    const updatedRows = await queryAs<LoadTenderRecord>(
      verifiedOrgId,
      `UPDATE load_tenders
          SET status = 'ACCEPTED',
              rate_con_number = $2,
              responded_at = now(),
              notes = COALESCE($3, notes)
        WHERE id = $1
      RETURNING id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
                tender_mode, rank_order, offered_amount_minor::int, currency, status,
                rate_con_number, expires_at, responded_at, notes, created_at`,
      [params.tenderId, rateCon, params.notes ?? null],
    );
    // Cancel all remaining queued/offered tenders for the same shipment
    await queryAs(
      verifiedOrgId,
      `UPDATE load_tenders
          SET status = 'CANCELLED'
        WHERE shipment_ref = $1
          AND id <> $2
          AND status IN ('QUEUED', 'OFFERED')`,
      [current.shipment_ref, params.tenderId],
    );
    return { updated: updatedRows[0], cascadedNext: null };
  }

  // DECLINE -> mark declined and cascade to next QUEUED carrier in WATERFALL mode
  const declinedRows = await queryAs<LoadTenderRecord>(
    verifiedOrgId,
    `UPDATE load_tenders
        SET status = 'DECLINED',
            responded_at = now(),
            notes = COALESCE($2, notes)
      WHERE id = $1
    RETURNING id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
              tender_mode, rank_order, offered_amount_minor::int, currency, status,
              rate_con_number, expires_at, responded_at, notes, created_at`,
    [params.tenderId, params.notes ?? null],
  );

  let cascadedNext: LoadTenderRecord | null = null;
  if (current.tender_mode === "WATERFALL") {
    const timeoutMs = Math.max(15, params.timeoutMinutes ?? 60) * 60_000;
    const nextExpiry = new Date(Date.now() + timeoutMs).toISOString();
    const nextRows = await queryAs<LoadTenderRecord>(
      verifiedOrgId,
      `UPDATE load_tenders
          SET status = 'OFFERED',
              expires_at = $3
        WHERE id = (
          SELECT id FROM load_tenders
           WHERE shipment_ref = $1
             AND status = 'QUEUED'
             AND rank_order > $2
           ORDER BY rank_order ASC
           LIMIT 1
        )
      RETURNING id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
                tender_mode, rank_order, offered_amount_minor::int, currency, status,
                rate_con_number, expires_at, responded_at, notes, created_at`,
      [current.shipment_ref, current.rank_order, nextExpiry],
    );
    cascadedNext = nextRows[0] ?? null;
  }

  return { updated: declinedRows[0], cascadedNext };
}

export async function listLoadTenders(
  orgId: string,
  shipmentRef?: string,
): Promise<LoadTenderRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listLoadTenders");
  if (shipmentRef?.trim()) {
    return queryAs<LoadTenderRecord>(
      verifiedOrgId,
      `SELECT id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
              tender_mode, rank_order, offered_amount_minor::int, currency, status,
              rate_con_number, expires_at, responded_at, notes, created_at
         FROM load_tenders
        WHERE shipment_ref = $1
        ORDER BY rank_order ASC, created_at DESC`,
      [shipmentRef.trim()],
    );
  }
  return queryAs<LoadTenderRecord>(
    verifiedOrgId,
    `SELECT id, shipment_id, shipment_ref, carrier_id, carrier_code, carrier_name,
            tender_mode, rank_order, offered_amount_minor::int, currency, status,
            rate_con_number, expires_at, responded_at, notes, created_at
       FROM load_tenders
      ORDER BY created_at DESC
      LIMIT 100`,
    [],
  );
}
