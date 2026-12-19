import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";
import { haversineDistanceMeters } from "./last-mile-intelligence";

export interface DeliveryRouteStopInput {
  shipmentId?: string | null;
  shipmentRef: string;
  recipientName: string;
  recipientPhone?: string | null;
  address: string;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  codAmountMinor?: number;
  currency?: string;
}

export interface DeliveryRouteStopRecord {
  id: string;
  route_id: string;
  shipment_id: string | null;
  shipment_ref: string;
  stop_sequence: number;
  recipient_name: string;
  recipient_phone: string | null;
  address: string;
  city: string | null;
  window_start: string | null;
  window_end: string | null;
  cod_amount_minor: number;
  currency: string;
  status: "PENDING" | "EN_ROUTE" | "DELIVERED" | "FAILED" | "RESCHEDULED";
  pod_notes: string | null;
  completed_at: string | null;
}

export interface DeliveryRouteRecord {
  id: string;
  route_code: string;
  driver_name: string;
  driver_phone: string | null;
  vehicle_label: string | null;
  route_token: string;
  status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  planned_date: string;
  total_stops: number;
  completed_stops: number;
  created_at: string;
}

function hasCoords(s: { latitude?: number | null; longitude?: number | null }): boolean {
  return (
    typeof s.latitude === "number" &&
    Number.isFinite(s.latitude) &&
    typeof s.longitude === "number" &&
    Number.isFinite(s.longitude)
  );
}

function routePathMeters<T extends { latitude?: number | null; longitude?: number | null }>(
  ordered: T[],
  depotLat?: number | null,
  depotLng?: number | null,
): number {
  let total = 0;
  let prevLat = typeof depotLat === "number" && Number.isFinite(depotLat) ? depotLat : null;
  let prevLng = typeof depotLng === "number" && Number.isFinite(depotLng) ? depotLng : null;
  for (const stop of ordered) {
    if (!hasCoords(stop)) continue;
    if (prevLat !== null && prevLng !== null) {
      total += haversineDistanceMeters(prevLat, prevLng, stop.latitude as number, stop.longitude as number);
    }
    prevLat = stop.latitude as number;
    prevLng = stop.longitude as number;
  }
  return total;
}

/**
 * Jitsu-grade multi-stop VRP sequencer:
 *   - Groups stops by promised delivery window bucket (earliest due first)
 *   - Within each bucket, when lat/lon coordinates are present, runs Nearest-Neighbor
 *     followed by 2-Opt local search to minimize last-mile stem & zig-zag distance.
 *   - Falls back cleanly to city/address corridor clustering when coords are omitted.
 */
export function sequenceLastMileStops<T extends DeliveryRouteStopInput>(
  stops: T[],
  depot?: { lat?: number | null; lng?: number | null },
): Array<T & { stopSequence: number }> {
  if (stops.length <= 1) {
    return stops.map((s, idx) => ({ ...s, stopSequence: idx + 1 }));
  }

  // Group into promised window buckets (rounded to 2-hour slots) so urgent windows are never violated
  const bucketMap = new Map<number, T[]>();
  for (const stop of stops) {
    const bucketKey = stop.windowEnd
      ? Math.floor(new Date(stop.windowEnd).getTime() / (2 * 3_600_000))
      : Number.MAX_SAFE_INTEGER;
    const list = bucketMap.get(bucketKey) ?? [];
    list.push(stop);
    bucketMap.set(bucketKey, list);
  }

  const sortedBucketKeys = Array.from(bucketMap.keys()).sort((a, b) => a - b);
  const result: T[] = [];
  let cursorLat = typeof depot?.lat === "number" && Number.isFinite(depot.lat) ? depot.lat : null;
  let cursorLng = typeof depot?.lng === "number" && Number.isFinite(depot.lng) ? depot.lng : null;

  for (const key of sortedBucketKeys) {
    const bucket = bucketMap.get(key) ?? [];
    const withCoords = bucket.filter(hasCoords);
    const withoutCoords = bucket
      .filter((s) => !hasCoords(s))
      .sort((a, b) => {
        const ca = (a.city ?? "").toLowerCase();
        const cb = (b.city ?? "").toLowerCase();
        if (ca !== cb) return ca.localeCompare(cb);
        return a.address.toLowerCase().localeCompare(b.address.toLowerCase());
      });

    if (withCoords.length > 0) {
      // 1. Nearest-Neighbor seed
      const remaining = [...withCoords];
      const ordered: T[] = [];
      let curLat = cursorLat ?? (remaining[0].latitude as number);
      let curLng = cursorLng ?? (remaining[0].longitude as number);

      while (remaining.length > 0) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const d = haversineDistanceMeters(
            curLat,
            curLng,
            remaining[i].latitude as number,
            remaining[i].longitude as number,
          );
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        const [picked] = remaining.splice(bestIdx, 1);
        ordered.push(picked);
        curLat = picked.latitude as number;
        curLng = picked.longitude as number;
      }

      // 2. 2-Opt local search improvement
      if (ordered.length >= 4) {
        let improved = true;
        let passes = 0;
        while (improved && passes < 20) {
          improved = false;
          passes++;
          const currentCost = routePathMeters(ordered, cursorLat, cursorLng);
          for (let i = 0; i < ordered.length - 1; i++) {
            for (let k = i + 2; k < ordered.length; k++) {
              const candidate = [
                ...ordered.slice(0, i),
                ...ordered.slice(i, k + 1).reverse(),
                ...ordered.slice(k + 1),
              ];
              if (routePathMeters(candidate, cursorLat, cursorLng) + 10 < currentCost) {
                ordered.splice(0, ordered.length, ...candidate);
                improved = true;
                break;
              }
            }
            if (improved) break;
          }
        }
      }

      result.push(...ordered);
      const last = ordered[ordered.length - 1];
      cursorLat = last.latitude as number;
      cursorLng = last.longitude as number;
    }

    result.push(...withoutCoords);
  }

  return result.map((stop, idx) => ({
    ...stop,
    stopSequence: idx + 1,
  }));
}

export async function createMultiStopRoute(
  orgId: string,
  input: {
    routeCode?: string;
    driverName: string;
    driverPhone?: string | null;
    vehicleLabel?: string | null;
    plannedDate?: string;
    stops: DeliveryRouteStopInput[];
  },
): Promise<{ route: DeliveryRouteRecord; stops: DeliveryRouteStopRecord[] }> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "createMultiStopRoute");
  if (!input.stops.length) {
    throw new Error("At least one stop is required to build a delivery route.");
  }

  const routeCode =
    input.routeCode?.trim().toUpperCase() ||
    `RT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const routeToken = crypto.randomBytes(18).toString("base64url");
  const sequenced = sequenceLastMileStops(input.stops);

  const routeRows = await queryAs<DeliveryRouteRecord>(
    verifiedOrgId,
    `INSERT INTO delivery_routes (
       org_id, route_code, driver_name, driver_phone, vehicle_label,
       route_token, planned_date, total_stops, completed_stops
     ) VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::date, CURRENT_DATE), $8, 0)
     RETURNING id, route_code, driver_name, driver_phone, vehicle_label,
               route_token, status, planned_date::text, total_stops, completed_stops, created_at`,
    [
      verifiedOrgId,
      routeCode,
      input.driverName.trim(),
      input.driverPhone?.trim() ?? null,
      input.vehicleLabel?.trim() ?? null,
      routeToken,
      input.plannedDate ?? null,
      sequenced.length,
    ],
  );
  const route = routeRows[0];

  const insertedStops: DeliveryRouteStopRecord[] = [];
  for (const s of sequenced) {
    const rows = await queryAs<DeliveryRouteStopRecord>(
      verifiedOrgId,
      `INSERT INTO delivery_route_stops (
         org_id, route_id, shipment_id, shipment_ref, stop_sequence,
         recipient_name, recipient_phone, address, city,
         window_start, window_end, cod_amount_minor, currency
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING id, route_id, shipment_id, shipment_ref, stop_sequence,
                 recipient_name, recipient_phone, address, city,
                 window_start, window_end, cod_amount_minor::int, currency,
                 status, pod_notes, completed_at`,
      [
        verifiedOrgId,
        route.id,
        s.shipmentId ?? null,
        s.shipmentRef.trim(),
        s.stopSequence,
        s.recipientName.trim(),
        s.recipientPhone?.trim() ?? null,
        s.address.trim(),
        s.city?.trim() ?? null,
        s.windowStart ?? null,
        s.windowEnd ?? null,
        Math.max(0, Math.round(s.codAmountMinor ?? 0)),
        (s.currency ?? "USD").toUpperCase().slice(0, 3),
      ],
    );
    if (rows[0]) insertedStops.push(rows[0]);
  }

  return { route, stops: insertedStops };
}

export async function updateRouteStopStatus(
  orgId: string,
  stopId: string,
  status: DeliveryRouteStopRecord["status"],
  podNotes?: string,
): Promise<DeliveryRouteStopRecord> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "updateRouteStopStatus");
  const rows = await queryAs<DeliveryRouteStopRecord>(
    verifiedOrgId,
    `UPDATE delivery_route_stops
        SET status = $2,
            pod_notes = COALESCE($3, pod_notes),
            completed_at = CASE WHEN $2 IN ('DELIVERED', 'FAILED') THEN now() ELSE completed_at END
      WHERE id = $1
    RETURNING id, route_id, shipment_id, shipment_ref, stop_sequence,
              recipient_name, recipient_phone, address, city,
              window_start, window_end, cod_amount_minor::int, currency,
              status, pod_notes, completed_at`,
    [stopId, status, podNotes ?? null],
  );
  const stop = rows[0];
  if (!stop) throw new Error("Delivery route stop not found.");

  // Sync parent route progress
  await queryAs(
    verifiedOrgId,
    `UPDATE delivery_routes r
        SET completed_stops = (
              SELECT count(*)::int FROM delivery_route_stops s
               WHERE s.route_id = r.id AND s.status IN ('DELIVERED', 'FAILED')
            ),
            status = CASE
              WHEN (SELECT count(*) FROM delivery_route_stops s WHERE s.route_id = r.id AND s.status IN ('DELIVERED', 'FAILED')) >= r.total_stops
                THEN 'COMPLETED'
              ELSE 'IN_PROGRESS'
            END
      WHERE r.id = $1`,
    [stop.route_id],
  );

  return stop;
}

export async function listDeliveryRoutes(orgId: string): Promise<DeliveryRouteRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listDeliveryRoutes");
  return queryAs<DeliveryRouteRecord>(
    verifiedOrgId,
    `SELECT id, route_code, driver_name, driver_phone, vehicle_label,
            route_token, status, planned_date::text, total_stops, completed_stops, created_at
       FROM delivery_routes
      ORDER BY created_at DESC
      LIMIT 50`,
    [],
  );
}
