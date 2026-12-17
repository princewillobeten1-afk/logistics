import { queryAs } from "@/lib/db";
import { ensureCurrencyExists } from "@/lib/finance/store";

export type ClaimKind = "SHORTAGE" | "DAMAGE" | "LOSS" | "DELAY" | "TEMPERATURE" | "OTHER";
export type ClaimState = "OPEN" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "SETTLED" | "CLOSED";

export interface ClaimRecord {
  id: string;
  shipment_id: string;
  shipment_ref: string | null;
  carrier_id: string | null;
  carrier_name: string | null;
  kind: ClaimKind;
  description: string | null;
  amount_minor: number | null;
  currency: string | null;
  state: ClaimState;
  resolution_notes: string | null;
  evidence_document_ids: string[];
  opened_at: string;
  settled_at: string | null;
  settled_minor: number | null;
  created_at: string;
  updated_at: string;
}

export const CLAIM_KINDS: ClaimKind[] = [
  "DAMAGE",
  "LOSS",
  "SHORTAGE",
  "DELAY",
  "TEMPERATURE",
  "OTHER",
];

function mapClaim(r: Record<string, unknown>): ClaimRecord {
  return {
    id: String(r.id),
    shipment_id: String(r.shipment_id),
    shipment_ref: r.shipment_ref ? String(r.shipment_ref) : null,
    carrier_id: r.carrier_id ? String(r.carrier_id) : null,
    carrier_name: r.carrier_name ? String(r.carrier_name) : null,
    kind: String(r.kind) as ClaimKind,
    description: r.description ? String(r.description) : null,
    amount_minor: r.amount_minor === null || r.amount_minor === undefined ? null : Number(r.amount_minor),
    currency: r.currency ? String(r.currency).trim().toUpperCase() : null,
    state: String(r.state ?? "OPEN") as ClaimState,
    resolution_notes: r.resolution_notes ? String(r.resolution_notes) : null,
    evidence_document_ids: Array.isArray(r.evidence_document_ids)
      ? r.evidence_document_ids.map(String)
      : [],
    opened_at: r.opened_at ? new Date(String(r.opened_at)).toISOString() : new Date().toISOString(),
    settled_at: r.settled_at ? new Date(String(r.settled_at)).toISOString() : null,
    settled_minor: r.settled_minor === null || r.settled_minor === undefined ? null : Number(r.settled_minor),
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
    updated_at: r.updated_at ? new Date(String(r.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listClaims(orgId: string, state?: string): Promise<ClaimRecord[]> {
  const params: unknown[] = [];
  const where = state ? (params.push(state.toUpperCase()), `WHERE cl.state = $1`) : "";
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT cl.*, s.reference AS shipment_ref, ca.name AS carrier_name
       FROM public.claims cl
       LEFT JOIN public.shipments s ON s.id = cl.shipment_id
       LEFT JOIN public.carriers ca ON ca.id = cl.carrier_id
       ${where}
      ORDER BY cl.created_at DESC
      LIMIT 150`,
    params,
  );
  return rows.map(mapClaim);
}

export async function createClaim(
  orgId: string,
  input: {
    shipmentIdOrRef: string;
    carrierId?: string | null;
    kind: ClaimKind;
    description?: string | null;
    amountMinor?: number | null;
    currency?: string | null;
    evidenceDocumentIds?: string[];
  },
): Promise<ClaimRecord> {
  const ref = input.shipmentIdOrRef.trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
  const shipRows = await queryAs<{ id: string; reference: string }>(
    orgId,
    `SELECT id, reference FROM public.shipments WHERE ${isUuid ? "id = $1" : "UPPER(reference) = UPPER($1)"} LIMIT 1`,
    [ref],
  );
  if (shipRows.length === 0) throw new Error("Shipment not found.");
  const shipmentId = shipRows[0].id;

  const hasAmount = input.amountMinor !== null && input.amountMinor !== undefined && Number.isFinite(input.amountMinor);
  const amountMinor = hasAmount ? Math.max(0, Math.round(Number(input.amountMinor))) : null;
  const currency = hasAmount ? await ensureCurrencyExists(orgId, input.currency || "USD") : null;

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.claims (
       org_id, shipment_id, carrier_id, kind, description, amount_minor, currency, state, evidence_document_ids
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',$8)
     RETURNING *`,
    [
      orgId,
      shipmentId,
      input.carrierId || null,
      CLAIM_KINDS.includes(input.kind) ? input.kind : "OTHER",
      input.description?.trim() || null,
      amountMinor,
      currency,
      input.evidenceDocumentIds ?? [],
    ],
  );
  const created = mapClaim(rows[0]);
  created.shipment_ref = shipRows[0].reference;
  return created;
}

export async function updateClaim(
  orgId: string,
  claimId: string,
  input: { state?: ClaimState; settledMinor?: number | null; resolutionNotes?: string | null },
): Promise<ClaimRecord> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `UPDATE public.claims
        SET state = COALESCE($2, state),
            settled_minor = COALESCE($3, settled_minor),
            resolution_notes = COALESCE($4, resolution_notes),
            settled_at = CASE WHEN $2 = 'SETTLED' THEN COALESCE(settled_at, now()) ELSE settled_at END
      WHERE id = $1
      RETURNING *`,
    [
      claimId,
      input.state ?? null,
      input.settledMinor === undefined || input.settledMinor === null ? null : Math.max(0, Math.round(input.settledMinor)),
      input.resolutionNotes ?? null,
    ],
  );
  if (rows.length === 0) throw new Error("Claim not found.");
  return mapClaim(rows[0]);
}
