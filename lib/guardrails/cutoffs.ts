import { queryAs } from "@/lib/db";

export type CutoffKind = "VGM" | "SI" | "ISF_10_2" | "AES_EEI" | "CUSTOMS" | "CY_ERD" | "DOC_CUTOFF" | "GATE_IN";
export type CutoffUrgency = "COMPLETED" | "BREACHED" | "CRITICAL_4H" | "WARN_12H" | "ON_TRACK";

export interface ShipmentCutoffRecord {
  id: string;
  shipment_id: string;
  shipment_ref?: string;
  kind: CutoffKind;
  label: string | null;
  due_at: string;
  completed_at: string | null;
  required_docs: string[];
  missing_docs: string[];
  notes: string | null;
  hours_remaining: number;
  urgency: CutoffUrgency;
}

export const CUTOFF_DEFAULT_DOCS: Record<CutoffKind, string[]> = {
  VGM: ["PACKING_LIST"],
  SI: ["BOL", "COMMERCIAL_INVOICE", "PACKING_LIST"],
  ISF_10_2: ["COMMERCIAL_INVOICE", "PACKING_LIST", "BOL"],
  AES_EEI: ["COMMERCIAL_INVOICE"],
  CUSTOMS: ["COMMERCIAL_INVOICE", "PACKING_LIST", "CUSTOMS_DECLARATION"],
  CY_ERD: ["BOL"],
  DOC_CUTOFF: ["BOL", "COMMERCIAL_INVOICE"],
  GATE_IN: ["BOL", "LABEL"],
};

export function classifyCutoffUrgency(
  dueAtIso: string,
  completedAtIso: string | null | undefined,
  nowMs = Date.now(),
): { hoursRemaining: number; urgency: CutoffUrgency } {
  if (completedAtIso) return { hoursRemaining: 0, urgency: "COMPLETED" };
  const diffMs = new Date(dueAtIso).getTime() - nowMs;
  const hoursRemaining = Number((diffMs / 3600_000).toFixed(2));
  if (hoursRemaining <= 0) return { hoursRemaining, urgency: "BREACHED" };
  if (hoursRemaining <= 4) return { hoursRemaining, urgency: "CRITICAL_4H" };
  if (hoursRemaining <= 12) return { hoursRemaining, urgency: "WARN_12H" };
  return { hoursRemaining, urgency: "ON_TRACK" };
}

export async function listShipmentCutoffs(
  orgId: string,
  shipmentId: string,
): Promise<ShipmentCutoffRecord[]> {
  const [rows, docRows] = await Promise.all([
    queryAs<Record<string, unknown>>(
      orgId,
      `SELECT * FROM public.shipment_cutoffs WHERE shipment_id = $1 ORDER BY due_at ASC`,
      [shipmentId],
    ),
    queryAs<{ kind: string }>(
      orgId,
      `SELECT DISTINCT kind FROM public.documents WHERE shipment_id = $1`,
      [shipmentId],
    ),
  ]);
  const present = new Set(docRows.map((d) => String(d.kind).toUpperCase()));
  return rows.map((r) => {
    const dueAt = new Date(String(r.due_at)).toISOString();
    const completedAt = r.completed_at ? new Date(String(r.completed_at)).toISOString() : null;
    const reqDocs = Array.isArray(r.required_docs) ? r.required_docs.map((x) => String(x).toUpperCase()) : [];
    const { hoursRemaining, urgency } = classifyCutoffUrgency(dueAt, completedAt);
    return {
      id: String(r.id),
      shipment_id: String(r.shipment_id),
      kind: String(r.kind) as CutoffKind,
      label: r.label ? String(r.label) : null,
      due_at: dueAt,
      completed_at: completedAt,
      required_docs: reqDocs,
      missing_docs: reqDocs.filter((d) => !present.has(d)),
      notes: r.notes ? String(r.notes) : null,
      hours_remaining: hoursRemaining,
      urgency,
    };
  });
}

export async function createShipmentCutoff(
  orgId: string,
  input: {
    shipmentId: string;
    kind: CutoffKind;
    dueAt: string;
    label?: string | null;
    requiredDocs?: string[];
    notes?: string | null;
  },
): Promise<ShipmentCutoffRecord> {
  const reqDocs =
    input.requiredDocs && input.requiredDocs.length > 0
      ? input.requiredDocs.map((d) => d.toUpperCase())
      : CUTOFF_DEFAULT_DOCS[input.kind] ?? [];

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.shipment_cutoffs (org_id, shipment_id, kind, label, due_at, required_docs, notes)
     VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7)
     RETURNING *`,
    [orgId, input.shipmentId, input.kind, input.label?.trim() || null, input.dueAt, reqDocs, input.notes?.trim() || null],
  );
  const r = rows[0];
  const dueAt = new Date(String(r.due_at)).toISOString();
  const { hoursRemaining, urgency } = classifyCutoffUrgency(dueAt, null);
  return {
    id: String(r.id),
    shipment_id: String(r.shipment_id),
    kind: String(r.kind) as CutoffKind,
    label: r.label ? String(r.label) : null,
    due_at: dueAt,
    completed_at: null,
    required_docs: reqDocs,
    missing_docs: reqDocs,
    notes: r.notes ? String(r.notes) : null,
    hours_remaining: hoursRemaining,
    urgency,
  };
}

export async function completeShipmentCutoff(
  orgId: string,
  cutoffId: string,
  userId: string,
): Promise<void> {
  await queryAs(
    orgId,
    `UPDATE public.shipment_cutoffs SET completed_at = now(), completed_by = $2 WHERE id = $1`,
    [cutoffId, userId],
  );
}
