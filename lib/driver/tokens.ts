import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { queryAs, systemIdentityQuery } from "@/lib/db";
import { saveTenantDocumentBlobAsync } from "@/lib/documents/storage";
import { createInvoiceFromShipment } from "@/lib/finance/store";
import {
  evaluateDeliveryGeofence,
  verifyPodPhotoQuality,
  type GeofenceCheckResult,
  type PodPhotoQaResult,
} from "@/lib/sectors/last-mile-intelligence";

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token.trim()).digest("hex");
}

export function generateDeliveryOtp(): { otp: string; hash: string } {
  const otp = String(randomInt(100000, 999999));
  return { otp, hash: hashOpaqueToken(otp) };
}

export function verifyDeliveryOtp(candidate: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !candidate) return false;
  const clean = candidate.replace(/\s+/g, "").trim();
  if (!clean) return false;
  const a = Buffer.from(hashOpaqueToken(clean), "hex");
  const b = Buffer.from(storedHash, "hex");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export interface DriverTokenSummary {
  id: string;
  shipment_id: string;
  driver_name: string | null;
  driver_phone: string | null;
  vehicle_label: string | null;
  expires_at: string;
  revoked_at: string | null;
  last_accessed_at: string | null;
  created_at: string;
}

export async function createDriverTripToken(
  orgId: string,
  input: {
    shipmentId: string;
    driverName?: string | null;
    driverPhone?: string | null;
    vehicleLabel?: string | null;
    expiresInHours?: number;
    requireOtp?: boolean;
    requirePickupOtp?: boolean;
    createdBy?: string | null;
  },
): Promise<{ rawToken: string; otp: string | null; pickupOtp: string | null; record: DriverTokenSummary }> {
  const rawToken = randomBytes(24).toString("base64url");
  const tokenHash = hashOpaqueToken(rawToken);
  const hours = Math.min(Math.max(input.expiresInHours ?? 168, 1), 720); // default 7 days
  const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();

  let otp: string | null = null;
  if (input.requireOtp) {
    const generated = generateDeliveryOtp();
    otp = generated.otp;
    await queryAs(
      orgId,
      `UPDATE public.shipments
          SET delivery_otp_required = true,
              delivery_otp_hash = $2
        WHERE id = $1`,
      [input.shipmentId, generated.hash],
    );
  }

  let pickupOtp: string | null = null;
  let pickupOtpHash: string | null = null;
  if (input.requirePickupOtp) {
    const gen = generateDeliveryOtp();
    pickupOtp = gen.otp;
    pickupOtpHash = gen.hash;
  }

  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `INSERT INTO public.driver_trip_tokens (
       org_id, shipment_id, driver_name, driver_phone, vehicle_label,
       token_hash, expires_at, created_by, pickup_otp_hash, pickup_otp_required
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING id, shipment_id, driver_name, driver_phone, vehicle_label,
               expires_at, revoked_at, last_accessed_at, created_at`,
    [
      orgId,
      input.shipmentId,
      input.driverName?.trim() || null,
      input.driverPhone?.trim() || null,
      input.vehicleLabel?.trim() || null,
      tokenHash,
      expiresAt,
      input.createdBy || null,
      pickupOtpHash,
      Boolean(input.requirePickupOtp),
    ],
  );
  const r = rows[0];
  return {
    rawToken,
    otp,
    pickupOtp,
    record: {
      id: String(r.id),
      shipment_id: String(r.shipment_id),
      driver_name: r.driver_name ? String(r.driver_name) : null,
      driver_phone: r.driver_phone ? String(r.driver_phone) : null,
      vehicle_label: r.vehicle_label ? String(r.vehicle_label) : null,
      expires_at: new Date(String(r.expires_at)).toISOString(),
      revoked_at: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
      last_accessed_at: r.last_accessed_at ? new Date(String(r.last_accessed_at)).toISOString() : null,
      created_at: new Date(String(r.created_at)).toISOString(),
    },
  };
}

export async function listDriverTripTokens(orgId: string, shipmentId: string): Promise<DriverTokenSummary[]> {
  const rows = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT id, shipment_id, driver_name, driver_phone, vehicle_label,
            expires_at, revoked_at, last_accessed_at, created_at
       FROM public.driver_trip_tokens
      WHERE shipment_id = $1
      ORDER BY created_at DESC
      LIMIT 20`,
    [shipmentId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    shipment_id: String(r.shipment_id),
    driver_name: r.driver_name ? String(r.driver_name) : null,
    driver_phone: r.driver_phone ? String(r.driver_phone) : null,
    vehicle_label: r.vehicle_label ? String(r.vehicle_label) : null,
    expires_at: new Date(String(r.expires_at)).toISOString(),
    revoked_at: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
    last_accessed_at: r.last_accessed_at ? new Date(String(r.last_accessed_at)).toISOString() : null,
    created_at: new Date(String(r.created_at)).toISOString(),
  }));
}

export async function revokeDriverTripToken(orgId: string, tokenId: string): Promise<void> {
  await queryAs(
    orgId,
    `UPDATE public.driver_trip_tokens SET revoked_at = now() WHERE id = $1`,
    [tokenId],
  );
}

export interface SanitizedDriverTrip {
  orgName: string;
  driverName: string | null;
  vehicleLabel: string | null;
  shipment: {
    reference: string;
    state: string;
    originCity: string;
    originAddress: string | null;
    destinationCity: string;
    destinationAddress: string | null;
    recipientName: string | null;
    recipientPhone: string | null;
    cargoDescription: string | null;
    weightKg: number | null;
    packageCount: number | null;
    deadline: string | null;
    codAmountMinor: number;
    codCurrency: string | null;
    codStatus: string;
    otpRequired: boolean;
    pickupOtpRequired: boolean;
    pickupVerified: boolean;
  };
  recentEvents: { eventType: string; notes: string | null; occurredAt: string }[];
  attempts: { attemptNumber: number; outcome: string; ndrReason: string | null; recordedAt: string }[];
}

async function resolveDriverTokenRow(rawToken: string) {
  if (!rawToken || rawToken.length < 16) return null;
  const hash = hashOpaqueToken(rawToken);
  const rows = await systemIdentityQuery<Record<string, unknown>>(
    `SELECT t.id AS token_id, t.org_id, t.shipment_id, t.driver_name, t.vehicle_label,
            t.expires_at, t.revoked_at, t.pickup_otp_required, t.pickup_otp_hash, t.pickup_verified_at,
            o.name AS org_name
       FROM public.driver_trip_tokens t
       JOIN public.organisations o ON o.id = t.org_id
      WHERE t.token_hash = $1
      LIMIT 1`,
    [hash],
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  if (row.revoked_at) return null;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) return null;
  return {
    tokenId: String(row.token_id),
    orgId: String(row.org_id),
    shipmentId: String(row.shipment_id),
    driverName: row.driver_name ? String(row.driver_name) : null,
    vehicleLabel: row.vehicle_label ? String(row.vehicle_label) : null,
    pickupOtpRequired: Boolean(row.pickup_otp_required),
    pickupOtpHash: row.pickup_otp_hash ? String(row.pickup_otp_hash) : null,
    pickupVerified: Boolean(row.pickup_verified_at),
    orgName: String(row.org_name ?? "LogisOps"),
  };
}

export async function getDriverTripByToken(rawToken: string): Promise<SanitizedDriverTrip | null> {
  const ctx = await resolveDriverTokenRow(rawToken);
  if (!ctx) return null;

  await queryAs(
    ctx.orgId,
    `UPDATE public.driver_trip_tokens SET last_accessed_at = now() WHERE id = $1`,
    [ctx.tokenId],
  ).catch(() => {});

  const shipRows = await queryAs<Record<string, unknown>>(
    ctx.orgId,
    `SELECT reference, state, origin, destination, cargo, deadline,
            cod_amount_minor, cod_currency, cod_status, delivery_otp_required
       FROM public.shipments
      WHERE id = $1 LIMIT 1`,
    [ctx.shipmentId],
  );
  if (shipRows.length === 0) return null;
  const s = shipRows[0];
  const origin = (s.origin ?? {}) as Record<string, unknown>;
  const dest = (s.destination ?? {}) as Record<string, unknown>;
  const cargo = (s.cargo ?? {}) as Record<string, unknown>;

  const events = await queryAs<Record<string, unknown>>(
    ctx.orgId,
    `SELECT type, payload, created_at
       FROM public.shipment_events
      WHERE shipment_id = $1
      ORDER BY seq DESC
      LIMIT 10`,
    [ctx.shipmentId],
  );

  const attempts = await queryAs<Record<string, unknown>>(
    ctx.orgId,
    `SELECT attempt_number, outcome, ndr_reason, recorded_at
       FROM public.delivery_attempts
      WHERE shipment_id = $1
      ORDER BY attempt_number DESC
      LIMIT 10`,
    [ctx.shipmentId],
  );

  return {
    orgName: ctx.orgName,
    driverName: ctx.driverName,
    vehicleLabel: ctx.vehicleLabel,
    shipment: {
      reference: String(s.reference),
      state: String(s.state),
      originCity: String(origin.city ?? origin.name ?? "Origin"),
      originAddress: origin.address ? String(origin.address) : origin.line1 ? String(origin.line1) : null,
      destinationCity: String(dest.city ?? dest.name ?? "Destination"),
      destinationAddress: dest.address ? String(dest.address) : dest.line1 ? String(dest.line1) : null,
      recipientName: dest.contact_name ? String(dest.contact_name) : null,
      recipientPhone: dest.contact_phone ? String(dest.contact_phone) : null,
      cargoDescription: cargo.description ? String(cargo.description) : cargo.commodity ? String(cargo.commodity) : null,
      weightKg: cargo.weight_kg ? Number(cargo.weight_kg) : null,
      packageCount: cargo.pieces ? Number(cargo.pieces) : cargo.package_count ? Number(cargo.package_count) : null,
      deadline: s.deadline ? new Date(String(s.deadline)).toISOString() : null,
      codAmountMinor: Number(s.cod_amount_minor ?? 0),
      codCurrency: s.cod_currency ? String(s.cod_currency).trim() : null,
      codStatus: String(s.cod_status ?? "NONE"),
      otpRequired: Boolean(s.delivery_otp_required),
      pickupOtpRequired: ctx.pickupOtpRequired,
      pickupVerified: ctx.pickupVerified,
    },
    recentEvents: events.map((e) => {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      return {
        eventType: String(e.type),
        notes: p.notes ? String(p.notes) : p.reason ? String(p.reason) : null,
        occurredAt: new Date(String(e.created_at)).toISOString(),
      };
    }),
    attempts: attempts.map((a) => ({
      attemptNumber: Number(a.attempt_number ?? 1),
      outcome: String(a.outcome),
      ndrReason: a.ndr_reason ? String(a.ndr_reason) : null,
      recordedAt: new Date(String(a.recorded_at)).toISOString(),
    })),
  };
}

function decodeDataUrl(dataUrl: string, maxBytes = 6 * 1024 * 1024): { bytes: Buffer; contentType: string; ext: string } | null {
  const match = /^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const contentType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (bytes.length === 0 || bytes.length > maxBytes) return null;
  return { bytes, contentType, ext: contentType === "image/png" ? ".png" : ".jpg" };
}

export async function performDriverAction(
  rawToken: string,
  input: {
    action: "PICKED_UP" | "IN_TRANSIT" | "ARRIVED" | "DELIVERED" | "FAILED_ATTEMPT" | "GPS_PING";
    latitude?: number | null;
    longitude?: number | null;
    notes?: string | null;
    recipientName?: string | null;
    otp?: string | null;
    pickupOtp?: string | null;
    ndrReason?: string | null;
    codCollected?: boolean;
    photoDataUrl?: string | null;
    signatureDataUrl?: string | null;
    geofenceOverrideReason?: string | null;
  },
): Promise<{
  ok: true;
  state: string;
  geofence?: GeofenceCheckResult | null;
  podQa?: PodPhotoQaResult | null;
}> {
  const ctx = await resolveDriverTokenRow(rawToken);
  if (!ctx) throw new Error("Invalid or expired driver link.");

  const shipRows = await queryAs<Record<string, unknown>>(
    ctx.orgId,
    `SELECT id, reference, state, destination, cod_amount_minor, cod_status, delivery_otp_required, delivery_otp_hash
       FROM public.shipments WHERE id = $1 LIMIT 1`,
    [ctx.shipmentId],
  );
  if (shipRows.length === 0) throw new Error("Shipment not found.");
  const ship = shipRows[0];
  const currentState = String(ship.state);
  const actor = `driver:${ctx.driverName || ctx.tokenId.slice(0, 8)}`;

  const lat = Number.isFinite(Number(input.latitude)) ? Number(input.latitude) : null;
  const lng = Number.isFinite(Number(input.longitude)) ? Number(input.longitude) : null;

  if (input.action === "PICKED_UP" && ctx.pickupOtpRequired && !ctx.pickupVerified) {
    const valid = verifyDeliveryOtp(input.pickupOtp ?? "", ctx.pickupOtpHash);
    if (!valid) {
      throw new Error("Invalid pickup OTP/PIN. Warehouse dock verification is required to prevent unauthorized pickup / double brokering.");
    }
    await queryAs(
      ctx.orgId,
      `UPDATE public.driver_trip_tokens SET pickup_verified_at = now(), pickup_lat = $2, pickup_lng = $3 WHERE id = $1`,
      [ctx.tokenId, lat, lng],
    );
  }

  let geofenceResult: GeofenceCheckResult | null = null;
  if (input.action === "DELIVERED") {
    if (Boolean(ship.delivery_otp_required)) {
      const valid = verifyDeliveryOtp(input.otp ?? "", ship.delivery_otp_hash ? String(ship.delivery_otp_hash) : null);
      if (!valid) {
        throw new Error("Invalid delivery OTP/PIN. Please ask the recipient for their 6-digit code.");
      }
    }

    const dest = (ship.destination ?? {}) as Record<string, unknown>;
    const destLat = Number(dest.lat ?? dest.latitude);
    const destLng = Number(dest.lng ?? dest.lon ?? dest.longitude);
    geofenceResult = evaluateDeliveryGeofence({
      driverLat: lat,
      driverLng: lng,
      destLat: Number.isFinite(destLat) ? destLat : null,
      destLng: Number.isFinite(destLng) ? destLng : null,
      maxRadiusMeters: 150,
      overrideReason: input.geofenceOverrideReason ?? null,
    });
    if (!geofenceResult.allowed) {
      throw new Error(geofenceResult.message);
    }
  }

  let photoDocId: string | null = null;
  let sigDocId: string | null = null;
  let podQaResult: PodPhotoQaResult | null = null;

  if (input.photoDataUrl) {
    const decoded = decodeDataUrl(input.photoDataUrl);
    if (decoded) {
      podQaResult = await verifyPodPhotoQuality({
        bytes: decoded.bytes,
        contentType: decoded.contentType,
      });
      if (!podQaResult.accepted) {
        throw new Error(podQaResult.reason);
      }
      const saved = await saveTenantDocumentBlobAsync({
        orgId: ctx.orgId,
        filename: `pod-${String(ship.reference)}${decoded.ext}`,
        contentType: decoded.contentType,
        bytes: decoded.bytes,
      });
      const docRows = await queryAs<{ id: string }>(
        ctx.orgId,
        `INSERT INTO public.documents (org_id, shipment_id, kind, direction, filename, content_type, storage_key, storage_uri, sha256)
         VALUES ($1,$2,'POD','INBOUND',$3,$4,$5,$5,$6) RETURNING id`,
        [ctx.orgId, ctx.shipmentId, saved.filename, saved.contentType, saved.storageKey, saved.sha256],
      );
      photoDocId = docRows[0]?.id ?? null;
    }
  }

  if (input.signatureDataUrl) {
    const decoded = decodeDataUrl(input.signatureDataUrl);
    if (decoded) {
      const saved = await saveTenantDocumentBlobAsync({
        orgId: ctx.orgId,
        filename: `sig-${String(ship.reference)}${decoded.ext}`,
        contentType: decoded.contentType,
        bytes: decoded.bytes,
      });
      const docRows = await queryAs<{ id: string }>(
        ctx.orgId,
        `INSERT INTO public.documents (org_id, shipment_id, kind, direction, filename, content_type, storage_key, storage_uri, sha256)
         VALUES ($1,$2,'SIGNATURE','INBOUND',$3,$4,$5,$5,$6) RETURNING id`,
        [ctx.orgId, ctx.shipmentId, saved.filename, saved.contentType, saved.storageKey, saved.sha256],
      );
      sigDocId = docRows[0]?.id ?? null;
    }
  }

  // Record tracking_events GPS/milestone ping
  await queryAs(ctx.orgId, `SELECT public.ensure_tracking_partition(CURRENT_DATE)`).catch(() => {});
  await queryAs(
    ctx.orgId,
    `INSERT INTO public.tracking_events (org_id, shipment_id, occurred_at, source, event_type, latitude, longitude)
     VALUES ($1,$2,now(),'DRIVER_APP',$3,$4,$5)`,
    [ctx.orgId, ctx.shipmentId, input.action, lat, lng],
  ).catch(() => {});

  const stateMap: Record<typeof input.action, string | null> = {
    PICKED_UP: "IN_TRANSIT",
    IN_TRANSIT: "IN_TRANSIT",
    ARRIVED: "OUT_FOR_DELIVERY",
    DELIVERED: "DELIVERED",
    FAILED_ATTEMPT: "EXCEPTION",
    GPS_PING: null,
  };
  const nextState = stateMap[input.action] ?? currentState;

  if (nextState !== currentState) {
    const codMinor = Number(ship.cod_amount_minor ?? 0);
    const markCod = input.action === "DELIVERED" && input.codCollected && codMinor > 0;
    await queryAs(
      ctx.orgId,
      `UPDATE public.shipments
          SET state = $2,
              version = version + 1,
              cod_status = CASE WHEN $3 THEN 'COLLECTED_BY_DRIVER' ELSE cod_status END,
              cod_collected_at = CASE WHEN $3 THEN COALESCE(cod_collected_at, now()) ELSE cod_collected_at END
        WHERE id = $1`,
      [ctx.shipmentId, nextState, markCod],
    );
  }

  if (input.action === "DELIVERED" || input.action === "FAILED_ATTEMPT") {
    const countRows = await queryAs<{ c: string }>(
      ctx.orgId,
      `SELECT COUNT(*)::text AS c FROM public.delivery_attempts WHERE shipment_id = $1`,
      [ctx.shipmentId],
    );
    const attemptNumber = Number(countRows[0]?.c ?? 0) + 1;
    const codCollectedMinor =
      input.action === "DELIVERED" && input.codCollected ? Number(ship.cod_amount_minor ?? 0) : 0;

    await queryAs(
      ctx.orgId,
      `INSERT INTO public.delivery_attempts (
         org_id, shipment_id, driver_token_id, attempt_number, outcome, ndr_reason,
         recipient_name, photo_document_id, signature_document_id, otp_verified,
         cod_collected_minor, latitude, longitude, notes, recorded_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        ctx.orgId,
        ctx.shipmentId,
        ctx.tokenId,
        attemptNumber,
        input.action === "DELIVERED" ? "DELIVERED" : "FAILED",
        input.ndrReason?.trim() || null,
        input.recipientName?.trim() || null,
        photoDocId,
        sigDocId,
        Boolean(ship.delivery_otp_required) && input.action === "DELIVERED",
        codCollectedMinor,
        lat,
        lng,
        input.notes?.trim() || null,
        actor,
      ],
    );

    if (input.action === "DELIVERED") {
      // Auto-draft AR invoice on POD capture if none exists yet (compresses DSO)
      try {
        const existingAr = await queryAs<{ c: string }>(
          ctx.orgId,
          `SELECT COUNT(*)::text AS c FROM public.invoices WHERE shipment_id = $1 AND direction = 'RECEIVABLE' AND state <> 'VOID'`,
          [ctx.shipmentId],
        );
        if (Number(existingAr[0]?.c ?? 0) === 0) {
          await createInvoiceFromShipment(ctx.orgId, ctx.shipmentId, {
            direction: "RECEIVABLE",
            state: "DRAFT",
          });
        }
      } catch {
        // Non-blocking: never fail ePOD capture if auto-drafting fails
      }

      await queryAs(
        ctx.orgId,
        `INSERT INTO public.team_notifications (
           org_id, kind, severity, target_roles, shipment_id, shipment_ref, title, body, action_url
         ) VALUES ($1,'ORDER_DELIVERED','INFO',ARRAY['ADMIN','DISPATCHER'],$2,$3,$4,$5,$6)`,
        [
          ctx.orgId,
          ctx.shipmentId,
          String(ship.reference),
          `Delivered: ${String(ship.reference)}`,
          `ePOD recorded by ${ctx.driverName || "driver"}${input.recipientName ? ` (signed by ${input.recipientName})` : ""}.`,
          `/shipments/${encodeURIComponent(String(ship.reference))}`,
        ],
      ).catch(() => {});
    }
  }

  // Append shipment_events
  const seqRows = await queryAs<{ next_seq: number }>(
    ctx.orgId,
    `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM public.shipment_events WHERE shipment_id = $1`,
    [ctx.shipmentId],
  );
  await queryAs(
    ctx.orgId,
    `INSERT INTO public.shipment_events (org_id, shipment_id, seq, type, from_state, to_state, payload, actor)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [
      ctx.orgId,
      ctx.shipmentId,
      Number(seqRows[0]?.next_seq ?? 1),
      `driver.${input.action.toLowerCase()}`,
      currentState,
      nextState,
      JSON.stringify({
        notes: input.notes?.trim() || null,
        ndr_reason: input.ndrReason?.trim() || null,
        recipient_name: input.recipientName?.trim() || null,
        photo_document_id: photoDocId,
        signature_document_id: sigDocId,
        latitude: lat,
        longitude: lng,
        geofence: geofenceResult,
        pod_qa: podQaResult,
      }),
      actor,
    ],
  );

  return { ok: true, state: nextState, geofence: geofenceResult, podQa: podQaResult };
}

export interface PublicTrackingView {
  orgName: string;
  reference: string;
  state: string;
  originCity: string;
  destinationCity: string;
  cargoSummary: string | null;
  weightKg: number | null;
  packageCount: number | null;
  deadline: string | null;
  updatedAt: string;
  hasPod: boolean;
  timeline: { label: string; timestamp: string; detail: string | null }[];
}

export async function getPublicTrackingByReference(reference: string): Promise<PublicTrackingView | null> {
  const clean = reference.trim();
  if (!clean || clean.length < 3 || clean.length > 64) return null;

  const rows = await systemIdentityQuery<Record<string, unknown>>(
    `SELECT s.id, s.org_id, s.reference, s.state, s.origin, s.destination, s.cargo,
            s.deadline, s.updated_at, s.public_tracking_enabled, o.name AS org_name
       FROM public.shipments s
       JOIN public.organisations o ON o.id = s.org_id
      WHERE UPPER(s.reference) = UPPER($1)
        AND COALESCE(s.public_tracking_enabled, true) = true
      LIMIT 1`,
    [clean],
  );
  if (rows.length === 0) return null;
  const s = rows[0];
  const orgId = String(s.org_id);
  const shipmentId = String(s.id);
  const origin = (s.origin ?? {}) as Record<string, unknown>;
  const dest = (s.destination ?? {}) as Record<string, unknown>;
  const cargo = (s.cargo ?? {}) as Record<string, unknown>;

  const events = await queryAs<Record<string, unknown>>(
    orgId,
    `SELECT type, to_state, created_at
       FROM public.shipment_events
      WHERE shipment_id = $1
      ORDER BY seq DESC
      LIMIT 25`,
    [shipmentId],
  );

  const podRows = await queryAs<{ c: string }>(
    orgId,
    `SELECT COUNT(*)::text AS c FROM public.documents WHERE shipment_id = $1 AND kind IN ('POD','SIGNATURE')`,
    [shipmentId],
  );

  const labelMap: Record<string, string> = {
    "driver.picked_up": "Picked up by driver",
    "driver.in_transit": "In transit",
    "driver.arrived": "Arrived near destination",
    "driver.delivered": "Delivered (ePOD recorded)",
    "driver.failed_attempt": "Delivery attempt unsuccessful",
    "driver.gps_ping": "Location updated",
    "dispatch.dispatched": "Dispatched from warehouse",
    "dispatch.packed": "Packed & ready for pickup",
    "dispatch.picking": "Being picked at warehouse",
  };

  return {
    orgName: String(s.org_name ?? "LogisOps"),
    reference: String(s.reference),
    state: String(s.state),
    originCity: String(origin.city ?? origin.name ?? "Origin"),
    destinationCity: String(dest.city ?? dest.name ?? "Destination"),
    cargoSummary: cargo.description ? String(cargo.description) : cargo.commodity ? String(cargo.commodity) : null,
    weightKg: cargo.weight_kg ? Number(cargo.weight_kg) : null,
    packageCount: cargo.pieces ? Number(cargo.pieces) : cargo.package_count ? Number(cargo.package_count) : null,
    deadline: s.deadline ? new Date(String(s.deadline)).toISOString() : null,
    updatedAt: new Date(String(s.updated_at)).toISOString(),
    hasPod: Number(podRows[0]?.c ?? 0) > 0,
    timeline: events.map((e) => {
      const t = String(e.type);
      return {
        label: labelMap[t] || t.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        timestamp: new Date(String(e.created_at)).toISOString(),
        detail: e.to_state ? `Status: ${String(e.to_state).replace(/_/g, " ")}` : null,
      };
    }),
  };
}
