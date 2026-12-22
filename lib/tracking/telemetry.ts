import { haversineDistanceKm } from "@/lib/driver-dispatch";
import { lookupHubGeo, normalizeTransportMode, type TransportMode } from "@/lib/planning";

export type TrackingHealthStatus =
  | "ON_TRACK"
  | "AT_RISK"
  | "DELAYED"
  | "SILENT_CARRIER"
  | "STALLED_BOOKING";

export interface ShipmentTrackingInput {
  reference: string;
  state: string;
  mode?: string | null;
  primarySector?: string | null;
  destinationCity?: string | null;
  destinationCoords?: { lat: number; lon: number } | null;
  deadlineIso?: string | null;
  plannedEtaIso?: string | null;
  lastUpdateIso?: string | null;
  lastPingCoords?: { lat: number; lon: number } | null;
  nowMs?: number;
}

export interface ShipmentTrackingAssessment {
  reference: string;
  state: string;
  mode: TransportMode;
  status: TrackingHealthStatus;
  silenceThresholdHours: number;
  hoursSinceLastUpdate: number;
  isSilentCarrier: boolean;
  remainingKm: number | null;
  reconciledEtaIso: string | null;
  etaDriftHours: number | null;
  arrivalConfidencePct: number;
  recommendedAction: string | null;
}

const MODE_SPEED_AND_CIRCUITY: Record<TransportMode, { speedKmh: number; circuity: number }> = {
  ROAD: { speedKmh: 55, circuity: 1.25 },
  AIR: { speedKmh: 550, circuity: 1.05 },
  RAIL: { speedKmh: 45, circuity: 1.2 },
  SEA: { speedKmh: 30, circuity: 1.18 },
};

/**
 * Returns the maximum acceptable hours without a GPS/milestone ping before a
 * shipment is flagged as SILENT_CARRIER, calibrated to the business's sector and mode.
 */
export function getSilenceThresholdHours(
  primarySector?: string | null,
  mode?: string | null,
): number {
  const sector = primarySector?.trim().toUpperCase() ?? "";
  const m = normalizeTransportMode(mode);
  if (m === "SEA") return 24;
  if (
    sector === "REGIONAL_LAST_MILE" ||
    sector === "INTEGRATED_PARCEL_DEDICATED" ||
    sector === "COLD_CHAIN_WMS"
  ) {
    return 2;
  }
  if (m === "AIR") return 4;
  if (sector === "GLOBAL_FORWARDER_MARITIME") return 24;
  return 6;
}

/**
 * Pure, deterministic Shipment Tracking telemetry & ETA reconciliation engine.
 */
export function evaluateShipmentTracking(
  input: ShipmentTrackingInput,
): ShipmentTrackingAssessment {
  const nowMs =
    typeof input.nowMs === "number" && Number.isFinite(input.nowMs) ? input.nowMs : Date.now();
  const mode = normalizeTransportMode(input.mode);
  const stateUpper = input.state.trim().toUpperCase();
  const silenceThresholdHours = getSilenceThresholdHours(input.primarySector, mode);

  const lastUpdateMs = input.lastUpdateIso ? Date.parse(input.lastUpdateIso) : NaN;
  const hoursSinceLastUpdate = Number.isFinite(lastUpdateMs)
    ? Math.max(0, Math.round(((nowMs - lastUpdateMs) / 3_600_000) * 10) / 10)
    : 0;

  const isSilentCarrier =
    stateUpper === "IN_TRANSIT" && hoursSinceLastUpdate > silenceThresholdHours;
  const isStalledBooking =
    stateUpper === "BOOKED" && hoursSinceLastUpdate > Math.max(6, silenceThresholdHours);

  // GPS-reconciled remaining distance & ETA when live coordinates are available
  let remainingKm: number | null = null;
  let reconciledEtaMs: number | null = null;

  const destGeo =
    input.destinationCoords ??
    (input.destinationCity ? lookupHubGeo(input.destinationCity) : null);

  if (input.lastPingCoords && destGeo && stateUpper === "IN_TRANSIT") {
    const straightKm = haversineDistanceKm(
      input.lastPingCoords.lat,
      input.lastPingCoords.lon,
      destGeo.lat,
      destGeo.lon,
    );
    const { speedKmh, circuity } = MODE_SPEED_AND_CIRCUITY[mode];
    remainingKm = Math.round(straightKm * circuity * 10) / 10;
    const remainingHours = remainingKm / speedKmh;
    reconciledEtaMs = nowMs + remainingHours * 3_600_000;
  } else if (input.plannedEtaIso) {
    const parsedEta = Date.parse(input.plannedEtaIso);
    if (Number.isFinite(parsedEta)) {
      reconciledEtaMs = parsedEta;
    }
  }

  const deadlineMs = input.deadlineIso ? Date.parse(input.deadlineIso) : NaN;
  let etaDriftHours: number | null = null;
  if (reconciledEtaMs !== null && Number.isFinite(deadlineMs)) {
    etaDriftHours = Math.round(((reconciledEtaMs - deadlineMs) / 3_600_000) * 10) / 10;
  }

  // Classify tracking status & arrival confidence
  let status: TrackingHealthStatus = "ON_TRACK";
  let confidence = 94;
  let recommendedAction: string | null = null;

  if (!input.lastPingCoords && stateUpper === "IN_TRANSIT") {
    confidence -= 8;
  }

  if (isStalledBooking) {
    status = "STALLED_BOOKING";
    confidence -= 25;
    recommendedAction = `Escalate stalled BOOKED pickup (${hoursSinceLastUpdate}h with no dispatch scan) to warehouse/carrier.`;
  } else if (isSilentCarrier) {
    status = "SILENT_CARRIER";
    confidence -= 35;
    recommendedAction = `Trigger Voice Agent / carrier check-call — no telemetry ping for ${hoursSinceLastUpdate}h (threshold ${silenceThresholdHours}h).`;
  }

  if (etaDriftHours !== null) {
    if (etaDriftHours > 2) {
      status = "DELAYED";
      confidence -= Math.min(45, Math.round(etaDriftHours * 5));
      recommendedAction = `Proactively notify customer of +${etaDriftHours}h ETA drift and evaluate reroute/recovery options.`;
    } else if (etaDriftHours > 0) {
      if (status === "ON_TRACK") status = "AT_RISK";
      confidence -= 15;
      recommendedAction = `Monitor closely — projected ETA is +${etaDriftHours}h past promised SLA deadline.`;
    }
  }

  const arrivalConfidencePct = Math.max(15, Math.min(99, confidence));

  return {
    reference: input.reference,
    state: stateUpper,
    mode,
    status,
    silenceThresholdHours,
    hoursSinceLastUpdate,
    isSilentCarrier,
    remainingKm,
    reconciledEtaIso: reconciledEtaMs !== null ? new Date(reconciledEtaMs).toISOString() : null,
    etaDriftHours,
    arrivalConfidencePct,
    recommendedAction,
  };
}
