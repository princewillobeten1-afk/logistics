import { queryAs } from "@/lib/db";
import { haversineKm } from "@/lib/guardrails/fraud";

export interface BackhaulCandidate {
  id: string;
  reference: string;
  state: string;
  originCity: string;
  originLat: number | null;
  originLng: number | null;
  destCity: string;
  destLat: number | null;
  destLng: number | null;
  distanceKm: number;
}

export interface BackhaulOpportunity {
  inboundId: string;
  inboundRef: string;
  inboundLane: string;
  outboundId: string;
  outboundRef: string;
  outboundLane: string;
  deadheadKm: number;
  savedEmptyKm: number;
  matchReason: string;
}

function normCity(c: string): string {
  return c.trim().toLowerCase().replace(/,.*$/, "").trim();
}

export function computeBackhaulOpportunities(
  inboundLoads: BackhaulCandidate[],
  outboundLoads: BackhaulCandidate[],
  maxDeadheadKm = 120,
): BackhaulOpportunity[] {
  const results: BackhaulOpportunity[] = [];
  for (const inb of inboundLoads) {
    for (const out of outboundLoads) {
      if (inb.id === out.id) continue;
      let deadheadKm: number | null = null;
      let reason = "";

      if (
        inb.destLat !== null &&
        inb.destLng !== null &&
        out.originLat !== null &&
        out.originLng !== null
      ) {
        const d = haversineKm(inb.destLat, inb.destLng, out.originLat, out.originLng);
        if (d <= maxDeadheadKm) {
          deadheadKm = d;
          reason = `${d} km deadhead reposition`;
        }
      } else if (normCity(inb.destCity) && normCity(inb.destCity) === normCity(out.originCity)) {
        deadheadKm = 5;
        reason = `Same hub (${inb.destCity})`;
      }

      if (deadheadKm === null) continue;

      const returnBonus = normCity(out.destCity) === normCity(inb.originCity) ? 1.0 : 0.65;
      const savedEmptyKm = Math.max(0, Math.round(Math.max(out.distanceKm, 50) * returnBonus - deadheadKm));
      if (savedEmptyKm <= 0) continue;

      results.push({
        inboundId: inb.id,
        inboundRef: inb.reference,
        inboundLane: `${inb.originCity} → ${inb.destCity}`,
        outboundId: out.id,
        outboundRef: out.reference,
        outboundLane: `${out.originCity} → ${out.destCity}`,
        deadheadKm,
        savedEmptyKm,
        matchReason:
          normCity(out.destCity) === normCity(inb.originCity)
            ? `Direct return loop · ${reason}`
            : `Reload opportunity · ${reason}`,
      });
    }
  }
  results.sort((a, b) => b.savedEmptyKm - a.savedEmptyKm || a.deadheadKm - b.deadheadKm);
  return results.slice(0, 25);
}

function toCoord(obj: Record<string, unknown>, ...keys: string[]): number | null {
  for (const k of keys) {
    const n = Number(obj[k]);
    if (Number.isFinite(n) && n !== 0) return n;
  }
  return null;
}

export async function findBackhaulOpportunitiesForOrg(orgId: string): Promise<BackhaulOpportunity[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, reference, state, origin, destination, plan
       FROM public.shipments
      WHERE state IN ('BOOKED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'PLANNED', 'ALLOCATED', 'VALIDATED', 'SOURCING')
      ORDER BY updated_at DESC
      LIMIT 120`,
  );

  const candidates: BackhaulCandidate[] = rows.map((r) => {
    const o = (r.origin ?? {}) as Record<string, unknown>;
    const d = (r.destination ?? {}) as Record<string, unknown>;
    const p = (r.plan ?? {}) as Record<string, unknown>;
    return {
      id: String(r.id),
      reference: String(r.reference),
      state: String(r.state),
      originCity: String(o.city ?? o.name ?? ""),
      originLat: toCoord(o, "latitude", "lat"),
      originLng: toCoord(o, "longitude", "lng", "lon"),
      destCity: String(d.city ?? d.name ?? ""),
      destLat: toCoord(d, "latitude", "lat"),
      destLng: toCoord(d, "longitude", "lng", "lon"),
      distanceKm: Number(p.distance_km ?? 200) || 200,
    };
  });

  const inbound = candidates.filter((c) => ["BOOKED", "IN_TRANSIT", "OUT_FOR_DELIVERY"].includes(c.state));
  const outbound = candidates.filter((c) => ["PLANNED", "ALLOCATED", "VALIDATED", "SOURCING", "BOOKED"].includes(c.state));

  return computeBackhaulOpportunities(inbound, outbound);
}

export async function acceptBackhaulMatch(
  orgId: string,
  input: { inboundId: string; outboundId: string; deadheadKm: number; savedEmptyKm: number },
): Promise<void> {
  await queryAs(
    orgId,
    `INSERT INTO public.backhaul_matches (org_id, inbound_shipment_id, outbound_shipment_id, deadhead_km, saved_empty_km, status)
     VALUES ($1,$2,$3,$4,$5,'ACCEPTED')
     ON CONFLICT (org_id, inbound_shipment_id, outbound_shipment_id)
     DO UPDATE SET status = 'ACCEPTED', deadhead_km = EXCLUDED.deadhead_km, saved_empty_km = EXCLUDED.saved_empty_km`,
    [orgId, input.inboundId, input.outboundId, input.deadheadKm, input.savedEmptyKm],
  );
}
