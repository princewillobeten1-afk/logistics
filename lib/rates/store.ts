import { queryAs } from "@/lib/db";
import { ensureCurrencyExists } from "@/lib/finance/store";

export type RateBasis = "FLAT" | "PER_KG" | "PER_KM" | "PER_CBM";

export interface CarrierRateRecord {
  id: string;
  carrier_id: string;
  carrier_name: string | null;
  mode: string;
  origin_region: string | null;
  destination_region: string | null;
  basis: RateBasis;
  amount_minor: number;
  currency: string;
  min_charge_minor: number | null;
  transit_hours: number | null;
  valid_from: string;
  valid_to: string | null;
  contracted: boolean;
  created_at: string;
}

export function calculateRateChargeMinor(
  rate: Pick<CarrierRateRecord, "basis" | "amount_minor" | "min_charge_minor">,
  metrics: { weightKg?: number; distanceKm?: number; volumeCbm?: number },
): number {
  let raw = rate.amount_minor;
  if (rate.basis === "PER_KG") raw = rate.amount_minor * Math.max(metrics.weightKg ?? 0, 1);
  else if (rate.basis === "PER_KM") raw = rate.amount_minor * Math.max(metrics.distanceKm ?? 0, 1);
  else if (rate.basis === "PER_CBM") raw = rate.amount_minor * Math.max(metrics.volumeCbm ?? 0, 0.1);
  const rounded = Math.round(raw);
  return rate.min_charge_minor && rate.min_charge_minor > rounded ? rate.min_charge_minor : rounded;
}

export function matchBestCarrierRate(
  rates: CarrierRateRecord[],
  input: {
    mode: string;
    origin?: string;
    destination?: string;
    weightKg?: number;
    distanceKm?: number;
    asOf?: Date;
  },
): { rate: CarrierRateRecord; estimatedMinor: number } | null {
  const now = (input.asOf ?? new Date()).getTime();
  const mode = input.mode.trim().toUpperCase();
  const orig = (input.origin ?? "").trim().toLowerCase();
  const dest = (input.destination ?? "").trim().toLowerCase();

  const candidates = rates.filter((r) => {
    if (r.mode.toUpperCase() !== mode) return false;
    if (r.valid_from && new Date(r.valid_from).getTime() > now) return false;
    if (r.valid_to && new Date(r.valid_to).getTime() < now) return false;
    if (r.origin_region && orig && !orig.includes(r.origin_region.toLowerCase()) && r.origin_region !== "*") {
      return false;
    }
    if (r.destination_region && dest && !dest.includes(r.destination_region.toLowerCase()) && r.destination_region !== "*") {
      return false;
    }
    return true;
  });

  if (candidates.length === 0) return null;

  const scored = candidates.map((rate) => {
    const specificity = (rate.origin_region && rate.origin_region !== "*" ? 1 : 0) +
      (rate.destination_region && rate.destination_region !== "*" ? 1 : 0) +
      (rate.contracted ? 2 : 0);
    const estimatedMinor = calculateRateChargeMinor(rate, {
      weightKg: input.weightKg,
      distanceKm: input.distanceKm,
    });
    return { rate, specificity, estimatedMinor };
  });

  scored.sort((a, b) => {
    if (b.specificity !== a.specificity) return b.specificity - a.specificity;
    return a.estimatedMinor - b.estimatedMinor;
  });

  return { rate: scored[0].rate, estimatedMinor: scored[0].estimatedMinor };
}

function mapRate(r: Record<string, unknown>): CarrierRateRecord {
  return {
    id: String(r.id),
    carrier_id: String(r.carrier_id),
    carrier_name: r.carrier_name ? String(r.carrier_name) : null,
    mode: String(r.mode).toUpperCase(),
    origin_region: r.origin_region ? String(r.origin_region) : null,
    destination_region: r.destination_region ? String(r.destination_region) : null,
    basis: (String(r.basis ?? "FLAT").toUpperCase() as RateBasis),
    amount_minor: Number(r.amount_minor ?? 0),
    currency: String(r.currency ?? "USD").trim().toUpperCase(),
    min_charge_minor: r.min_charge_minor === null || r.min_charge_minor === undefined ? null : Number(r.min_charge_minor),
    transit_hours: r.transit_hours === null || r.transit_hours === undefined ? null : Number(r.transit_hours),
    valid_from: r.valid_from ? new Date(String(r.valid_from)).toISOString() : new Date().toISOString(),
    valid_to: r.valid_to ? new Date(String(r.valid_to)).toISOString() : null,
    contracted: Boolean(r.contracted),
    created_at: r.created_at ? new Date(String(r.created_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listCarrierRates(orgId: string, carrierId?: string): Promise<CarrierRateRecord[]> {
  const params: unknown[] = [];
  const where = carrierId ? (params.push(carrierId), `WHERE cr.carrier_id = $1`) : "";
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT cr.*, ca.name AS carrier_name
       FROM public.carrier_rates cr
       LEFT JOIN public.carriers ca ON ca.id = cr.carrier_id
       ${where}
      ORDER BY cr.contracted DESC, cr.created_at DESC
      LIMIT 250`,
    params,
  );
  return rows.map(mapRate);
}

export async function createCarrierRate(
  orgId: string,
  input: {
    carrierId: string;
    mode: string;
    originRegion?: string | null;
    destinationRegion?: string | null;
    basis?: RateBasis;
    amountMinor: number;
    currency: string;
    minChargeMinor?: number | null;
    transitHours?: number | null;
    validFrom?: string | null;
    validTo?: string | null;
    contracted?: boolean;
  },
): Promise<CarrierRateRecord> {
  if (!input.carrierId) throw new Error("Carrier is required.");
  const currency = await ensureCurrencyExists(orgId, input.currency);
  const mode = (input.mode || "ROAD").trim().toUpperCase();
  const basis: RateBasis = (["FLAT", "PER_KG", "PER_KM", "PER_CBM"].includes(String(input.basis))
    ? input.basis
    : "FLAT") as RateBasis;

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.carrier_rates (
       org_id, carrier_id, mode, origin_region, destination_region,
       basis, amount_minor, currency, min_charge_minor, transit_hours,
       valid_from, valid_to, contracted
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11::timestamptz, now()),$12::timestamptz,$13)
     RETURNING *`,
    [
      orgId,
      input.carrierId,
      mode,
      input.originRegion?.trim() || null,
      input.destinationRegion?.trim() || null,
      basis,
      Math.max(0, Math.round(Number(input.amountMinor))),
      currency,
      input.minChargeMinor ? Math.max(0, Math.round(Number(input.minChargeMinor))) : null,
      input.transitHours && Number(input.transitHours) > 0 ? Number(input.transitHours) : null,
      input.validFrom || null,
      input.validTo || null,
      Boolean(input.contracted),
    ],
  );
  return mapRate(rows[0]);
}

export async function deleteCarrierRate(orgId: string, id: string): Promise<void> {
  await queryAs(orgId, `DELETE FROM public.carrier_rates WHERE id = $1`, [id]);
}
