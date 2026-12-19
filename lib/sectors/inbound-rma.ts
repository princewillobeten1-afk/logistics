import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export interface AsnLineItem {
  sku: string;
  expected_qty: number;
  received_qty?: number;
  damaged_qty?: number;
  bin_code?: string;
}

export type AsnStatus =
  | "SCHEDULED"
  | "ARRIVED"
  | "RECEIVING"
  | "RECEIVED"
  | "OSD_QUARANTINE";

export interface InboundAsnRecord {
  id: string;
  asn_number: string;
  warehouse_id: string | null;
  warehouse_code: string | null;
  customer_name: string | null;
  supplier_name: string;
  expected_arrival_at: string | null;
  received_at: string | null;
  status: AsnStatus;
  lines: AsnLineItem[];
  osd_notes: string | null;
  created_at: string;
}

export interface OsAndDResult {
  hasDiscrepancy: boolean;
  nextStatus: AsnStatus;
  shortageUnits: number;
  overageUnits: number;
  damagedUnits: number;
  summary: string;
}

/**
 * Pure OS&D (Over, Short & Damaged) receiving evaluator for E-Commerce 3PL WRO/ASN workflows.
 */
export function evaluateAsnReceiving(lines: AsnLineItem[]): OsAndDResult {
  let shortageUnits = 0;
  let overageUnits = 0;
  let damagedUnits = 0;

  for (const line of lines) {
    const expected = Math.max(0, Number(line.expected_qty) || 0);
    const received = Math.max(0, Number(line.received_qty ?? expected) || 0);
    const damaged = Math.max(0, Number(line.damaged_qty ?? 0) || 0);
    if (received < expected) shortageUnits += expected - received;
    if (received > expected) overageUnits += received - expected;
    damagedUnits += damaged;
  }

  const hasDiscrepancy = shortageUnits > 0 || overageUnits > 0 || damagedUnits > 0;
  const parts: string[] = [];
  if (shortageUnits > 0) parts.push(`${shortageUnits} short`);
  if (overageUnits > 0) parts.push(`${overageUnits} over`);
  if (damagedUnits > 0) parts.push(`${damagedUnits} damaged`);

  return {
    hasDiscrepancy,
    nextStatus: hasDiscrepancy ? "OSD_QUARANTINE" : "RECEIVED",
    shortageUnits,
    overageUnits,
    damagedUnits,
    summary: hasDiscrepancy
      ? `OS&D Quarantine triggered: ${parts.join(", ")}.`
      : "Clean receive — all expected SKU quantities matched with zero damage.",
  };
}

export async function createInboundAsn(
  orgId: string,
  input: {
    asnNumber?: string;
    warehouseId?: string | null;
    warehouseCode?: string | null;
    customerName?: string | null;
    supplierName: string;
    expectedArrivalAt?: string | null;
    lines: AsnLineItem[];
  },
): Promise<InboundAsnRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "createInboundAsn");
  const asnNumber =
    input.asnNumber?.trim().toUpperCase() ||
    `ASN-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const rows = await queryAs<InboundAsnRecord>(
    verifiedOrgId,
    `INSERT INTO inbound_asns (
       org_id, asn_number, warehouse_id, warehouse_code, customer_name,
       supplier_name, expected_arrival_at, lines
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     RETURNING id, asn_number, warehouse_id, warehouse_code, customer_name,
               supplier_name, expected_arrival_at, received_at, status, lines, osd_notes, created_at`,
    [
      verifiedOrgId,
      asnNumber,
      input.warehouseId ?? null,
      input.warehouseCode?.trim().toUpperCase() ?? null,
      input.customerName?.trim() ?? null,
      input.supplierName.trim(),
      input.expectedArrivalAt ?? null,
      JSON.stringify(input.lines),
    ],
  );
  return rows[0];
}

export async function receiveInboundAsn(
  orgId: string,
  asnId: string,
  receivedLines: AsnLineItem[],
  notes?: string,
): Promise<{ record: InboundAsnRecord; osd: OsAndDResult }> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "receiveInboundAsn");
  const osd = evaluateAsnReceiving(receivedLines);
  const osdNotes = [osd.summary, notes?.trim()].filter(Boolean).join(" — ");

  const rows = await queryAs<InboundAsnRecord>(
    verifiedOrgId,
    `UPDATE inbound_asns
        SET lines = $2::jsonb,
            status = $3,
            received_at = now(),
            osd_notes = $4
      WHERE id = $1
    RETURNING id, asn_number, warehouse_id, warehouse_code, customer_name,
              supplier_name, expected_arrival_at, received_at, status, lines, osd_notes, created_at`,
    [asnId, JSON.stringify(receivedLines), osd.nextStatus, osdNotes],
  );
  if (!rows[0]) throw new Error("Inbound ASN not found.");
  return { record: rows[0], osd };
}

export async function listInboundAsns(orgId: string): Promise<InboundAsnRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listInboundAsns");
  return queryAs<InboundAsnRecord>(
    verifiedOrgId,
    `SELECT id, asn_number, warehouse_id, warehouse_code, customer_name,
            supplier_name, expected_arrival_at, received_at, status, lines, osd_notes, created_at
       FROM inbound_asns
      ORDER BY created_at DESC
      LIMIT 100`,
    [],
  );
}
