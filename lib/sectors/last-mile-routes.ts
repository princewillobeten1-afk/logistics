import crypto from "node:crypto";
import { queryAs } from "@/lib/db";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export interface DeliveryRouteStopInput {
  shipmentId?: string | null;
  shipmentRef: string;
  recipientName: string;
  recipientPhone?: string | null;
  address: string;
  city?: string | null;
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

/**
 * Pure multi-stop sequencer: orders stops by promised time window first,
 * then clusters by city/address corridor to reduce last-mile stem/zig-zag miles.
 */
export function sequenceLastMileStops<T extends DeliveryRouteStopInput>(
  stops: T[],
): Array<T & { stopSequence: number }> {
  const sorted = [...stops].sort((a, b) => {
    const wa = a.windowEnd ? new Date(a.windowEnd).getTime() : Number.MAX_SAFE_INTEGER;
    const wb = b.windowEnd ? new Date(b.windowEnd).getTime() : Number.MAX_SAFE_INTEGER;
    if (wa !== wb) return wa - wb;
    const ca = (a.city ?? "").toLowerCase();
    const cb = (b.city ?? "").toLowerCase();
    if (ca !== cb) return ca.localeCompare(cb);
    return a.address.toLowerCase().localeCompare(b.address.toLowerCase());
  });
  return sorted.map((stop, idx) => ({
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
