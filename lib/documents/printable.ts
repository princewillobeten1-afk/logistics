import QRCode from "qrcode";
import { queryAs } from "@/lib/db";

export type PrintableDocType =
  | "label"
  | "waybill"
  | "packing-slip"
  | "ebol"
  | "commercial-invoice";

export interface PrintableShipmentData {
  orgName: string;
  reference: string;
  state: string;
  customerRef: string | null;
  createdAt: string;
  deadline: string | null;
  origin: Record<string, unknown>;
  destination: Record<string, unknown>;
  cargo: Record<string, unknown>;
  plan: Record<string, unknown>;
  booking: Record<string, unknown>;
  codAmountMinor: number;
  codCurrency: string | null;
  codStatus: string;
  trackingUrl: string;
  qrSvg: string;
  items: { sku: string; name: string; quantity: number; weightKg: number | null; unitValueMinor: number | null; hsCode: string | null }[];
}

export async function generateQrSvg(text: string): Promise<string> {
  return QRCode.toString(text, {
    type: "svg",
    margin: 1,
    width: 140,
    errorCorrectionLevel: "M",
  });
}

export async function loadPrintableShipment(
  orgId: string,
  orgName: string,
  reference: string,
  baseUrl: string,
): Promise<PrintableShipmentData | null> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, reference, state, customer_ref, origin, destination, cargo, plan, booking,
            deadline, created_at, cod_amount_minor, cod_currency, cod_status
       FROM public.shipments
      WHERE UPPER(reference) = UPPER($1)
      LIMIT 1`,
    [reference.trim()],
  );
  if (rows.length === 0) return null;
  const s = rows[0];
  const shipmentId = String(s.id);
  const ref = String(s.reference);

  const itemRows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT oi.sku, oi.description, oi.quantity, oi.weight_kg, oi.unit_value_minor, oi.hs_code
       FROM public.order_items oi
       JOIN public.orders o ON o.id = oi.order_id
      WHERE o.shipment_id = $1`,
    [shipmentId],
  ).catch(() => []);

  const trackingUrl = `${baseUrl.replace(/\/+$/, "")}/track/${encodeURIComponent(ref)}`;
  const qrSvg = await generateQrSvg(trackingUrl);

  return {
    orgName,
    reference: ref,
    state: String(s.state),
    customerRef: s.customer_ref ? String(s.customer_ref) : null,
    createdAt: new Date(String(s.created_at)).toISOString(),
    deadline: s.deadline ? new Date(String(s.deadline)).toISOString() : null,
    origin: (s.origin ?? {}) as Record<string, unknown>,
    destination: (s.destination ?? {}) as Record<string, unknown>,
    cargo: (s.cargo ?? {}) as Record<string, unknown>,
    plan: (s.plan ?? {}) as Record<string, unknown>,
    booking: (s.booking ?? {}) as Record<string, unknown>,
    codAmountMinor: Number(s.cod_amount_minor ?? 0),
    codCurrency: s.cod_currency ? String(s.cod_currency).trim() : null,
    codStatus: String(s.cod_status ?? "NONE"),
    trackingUrl,
    qrSvg,
    items: itemRows.map((i) => ({
      sku: String(i.sku ?? "ITEM"),
      name: String(i.description ?? i.sku ?? "Cargo item"),
      quantity: Number(i.quantity ?? 1),
      weightKg: i.weight_kg ? Number(i.weight_kg) : null,
      unitValueMinor: i.unit_value_minor ? Number(i.unit_value_minor) : null,
      hsCode: i.hs_code ? String(i.hs_code) : null,
    })),
  };
}
