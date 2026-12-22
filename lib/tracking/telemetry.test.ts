import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateShipmentTracking,
  getSilenceThresholdHours,
} from "./telemetry";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");

test("Shipment Tracking: flags SILENT_CARRIER for Last-Mile courier after 2h threshold", () => {
  assert.equal(getSilenceThresholdHours("REGIONAL_LAST_MILE", "ROAD"), 2);
  const res = evaluateShipmentTracking({
    reference: "LM-101",
    state: "IN_TRANSIT",
    mode: "ROAD",
    primarySector: "REGIONAL_LAST_MILE",
    destinationCity: "Lagos",
    lastUpdateIso: "2026-12-22T08:30:00.000Z", // 3.5h ago
    nowMs: NOW_MS,
  });

  assert.equal(res.status, "SILENT_CARRIER");
  assert.equal(res.isSilentCarrier, true);
  assert.equal(res.hoursSinceLastUpdate, 3.5);
  assert.ok(res.recommendedAction?.includes("check-call"));
});

test("Shipment Tracking: Ocean SEA shipment uses 24h silence threshold (12h OK, 30h SILENT_CARRIER)", () => {
  assert.equal(getSilenceThresholdHours("GLOBAL_FORWARDER_MARITIME", "SEA"), 24);
  const okSea = evaluateShipmentTracking({
    reference: "OCN-201",
    state: "IN_TRANSIT",
    mode: "SEA",
    primarySector: "GLOBAL_FORWARDER_MARITIME",
    destinationCity: "Rotterdam",
    lastUpdateIso: "2026-12-22T00:00:00.000Z", // 12h ago -> normal for ocean
    nowMs: NOW_MS,
  });
  assert.equal(okSea.status, "ON_TRACK");
  assert.equal(okSea.isSilentCarrier, false);

  const silentSea = evaluateShipmentTracking({
    reference: "OCN-202",
    state: "IN_TRANSIT",
    mode: "SEA",
    primarySector: "GLOBAL_FORWARDER_MARITIME",
    destinationCity: "Rotterdam",
    lastUpdateIso: "2026-12-21T06:00:00.000Z", // 30h ago -> silent
    nowMs: NOW_MS,
  });
  assert.equal(silentSea.status, "SILENT_CARRIER");
  assert.equal(silentSea.isSilentCarrier, true);
});

test("Shipment Tracking: GPS-reconciled ETA drift flags DELAYED when truck cannot reach destination before deadline", () => {
  // Truck currently in Ibadan (7.3775, 3.947) heading to Abuja (~550+ road km away -> ~10h remaining)
  // Deadline is only 4h away -> ~+6h ETA drift
  const res = evaluateShipmentTracking({
    reference: "LG-301",
    state: "IN_TRANSIT",
    mode: "ROAD",
    primarySector: "FTL_SPECIALIZED_FLEET",
    destinationCity: "Abuja",
    deadlineIso: "2026-12-22T16:00:00.000Z", // +4h
    lastUpdateIso: "2026-12-22T11:30:00.000Z", // fresh ping 30m ago
    lastPingCoords: { lat: 7.3775, lon: 3.947 },
    nowMs: NOW_MS,
  });

  assert.equal(res.status, "DELAYED");
  assert.ok(res.remainingKm !== null && res.remainingKm > 450);
  assert.ok(res.etaDriftHours !== null && res.etaDriftHours > 4);
  assert.ok(res.arrivalConfidencePct < 75);
  assert.ok(res.recommendedAction?.includes("ETA drift"));
});

test("Shipment Tracking: enforces strict 2h silence threshold for COLD_CHAIN_WMS", () => {
  const res = evaluateShipmentTracking({
    reference: "CC-401",
    state: "IN_TRANSIT",
    mode: "ROAD",
    primarySector: "COLD_CHAIN_WMS",
    destinationCity: "Dallas",
    lastUpdateIso: "2026-12-22T09:00:00.000Z", // 3h ago > 2h threshold
    nowMs: NOW_MS,
  });

  assert.equal(res.status, "SILENT_CARRIER");
  assert.equal(res.silenceThresholdHours, 2);
});

test("Shipment Tracking: flags STALLED_BOOKING when BOOKED pickup sits unmoved > 6h", () => {
  const res = evaluateShipmentTracking({
    reference: "BK-501",
    state: "BOOKED",
    mode: "ROAD",
    primarySector: "FTL_SPECIALIZED_FLEET",
    destinationCity: "Chicago",
    lastUpdateIso: "2026-12-22T03:00:00.000Z", // 9h ago
    nowMs: NOW_MS,
  });

  assert.equal(res.status, "STALLED_BOOKING");
  assert.ok(res.recommendedAction?.includes("stalled BOOKED pickup"));
});
