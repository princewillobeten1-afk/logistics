import test from "node:test";
import assert from "node:assert/strict";
import { classifyBusinessProfile } from "@/lib/business-config/classifier";
import { LOGISTICS_SECTORS, SECTOR_CATALOG } from "@/lib/business-config/types";
import { handleMcpJsonRpc, LOGISOPS_MCP_TOOLS } from "@/lib/mcp/server";
import {
  computePalletDayCharge,
  evaluateTemperatureExcursion,
  orderLotsByFefo,
  validateTemperatureZonePutaway,
} from "./cold-chain";
import { evaluateLfdStatus } from "./drayage";
import { evaluateHosDispatchGuardrail } from "./fleet-compliance";
import {
  evaluateSection321Eligibility,
  generateMasterHouseNumbers,
  generateProNumber,
} from "./forwarding-consolidation";
import { evaluateAsnReceiving } from "./inbound-rma";
import {
  evaluateDeliveryGeofence,
  haversineDistanceMeters,
  validateAndNormalizeAddress,
  verifyPodPhotoQuality,
} from "./last-mile-intelligence";
import { sequenceLastMileStops } from "./last-mile-routes";
import { buildRateConfirmationNumber, buildTenderSequence } from "./tendering";

test("classifies all 9 US logistics sectors and hybrid multi-sector operators cleanly", () => {
  assert.equal(LOGISTICS_SECTORS.length, 9);
  for (const sector of LOGISTICS_SECTORS) {
    const def = SECTOR_CATALOG[sector];
    assert.ok(def.primaryIdentifierLabel.length > 0);
    assert.ok(def.agentDirectives.length > 0);
    const result = classifyBusinessProfile({
      businessModel: def.defaultArchetype,
      primarySector: sector,
      secondarySectors: sector === "FREIGHT_BROKERAGE_3PL" ? ["INTERMODAL_DRAYAGE"] : [],
      employeeCount: 60,
      vehicleCount: 20,
      warehouseCount: 3,
      branchCount: 2,
      monthlyShipments: 600,
      customerCount: 90,
      carrierCount: 25,
      transportModes: ["ROAD"],
      operatesInternationally: sector === "GLOBAL_FORWARDER_MARITIME",
      requiresCustomsClearance: sector === "GLOBAL_FORWARDER_MARITIME",
      managesThirdPartyClients: sector === "FREIGHT_BROKERAGE_3PL",
    });
    assert.equal(result.primarySector, sector);
    assert.equal(result.primaryIdentifierLabel, def.primaryIdentifierLabel);
    if (sector === "FREIGHT_BROKERAGE_3PL") {
      assert.deepEqual(result.secondarySectors, ["INTERMODAL_DRAYAGE"]);
      assert.ok(result.recommendedConfig.recommendedFeatures.includes("INTERNATIONAL_CUSTOMS"));
    }
  }
});

test("waterfall and broadcast load tendering sequence carriers and generate rate confirmation numbers", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const waterfall = buildTenderSequence({
    shipmentRef: "LG-49259",
    mode: "WATERFALL",
    timeoutMinutes: 45,
    now,
    candidates: [
      { carrierCode: "chrob", carrierName: "C.H. Robinson", offeredAmountMinor: 185000 },
      { carrierCode: "rxo", carrierName: "RXO Freight", offeredAmountMinor: 192000 },
    ],
  });
  assert.equal(waterfall[0].initialStatus, "OFFERED");
  assert.equal(waterfall[1].initialStatus, "QUEUED");
  assert.equal(waterfall[0].carrierCode, "CHROB");

  const broadcast = buildTenderSequence({
    shipmentRef: "LG-49259",
    mode: "BROADCAST",
    now,
    candidates: [
      { carrierCode: "tql", carrierName: "TQL", offeredAmountMinor: 180000 },
      { carrierCode: "echo", carrierName: "Echo Global", offeredAmountMinor: 180000 },
    ],
  });
  assert.equal(broadcast[0].initialStatus, "OFFERED");
  assert.equal(broadcast[1].initialStatus, "OFFERED");

  const rc = buildRateConfirmationNumber("LG-49259");
  assert.match(rc, /^RC-LG49259-[0-9A-F]{4}$/);
});

test("drayage LFD evaluator flags 24h warning, accruing demurrage, and cleared outgated containers", () => {
  const now = new Date("2026-12-19T12:00:00Z");

  const warn = evaluateLfdStatus(
    {
      container_number: "MSCU1234567",
      last_free_day_at: "2026-12-20T04:00:00Z",
      status: "AT_PORT",
      demurrage_daily_minor: 17500,
    },
    now,
  );
  assert.equal(warn.severity, "WARNING_24H");
  assert.equal(warn.estimatedDemurrageMinor, 0);

  const overdue = evaluateLfdStatus(
    {
      container_number: "MAEU7654321",
      last_free_day_at: "2026-12-17T06:00:00Z",
      status: "AT_PORT",
      demurrage_daily_minor: 20000,
    },
    now,
  );
  assert.equal(overdue.severity, "DEMURRAGE_ACCRUING");
  assert.equal(overdue.estimatedDemurrageMinor, 60000); // 3 days * $200

  const outgated = evaluateLfdStatus(
    {
      container_number: "MAEU7654321",
      last_free_day_at: "2026-12-17T06:00:00Z",
      status: "OUTGATED",
      demurrage_daily_minor: 20000,
    },
    now,
  );
  assert.equal(outgated.severity, "OK");
});

test("inbound ASN receiving detects clean receives vs OS&D quarantine", () => {
  const clean = evaluateAsnReceiving([
    { sku: "SKU-100", expected_qty: 50, received_qty: 50, damaged_qty: 0 },
  ]);
  assert.equal(clean.hasDiscrepancy, false);
  assert.equal(clean.nextStatus, "RECEIVED");

  const osd = evaluateAsnReceiving([
    { sku: "SKU-100", expected_qty: 50, received_qty: 46, damaged_qty: 2 },
    { sku: "SKU-200", expected_qty: 10, received_qty: 12, damaged_qty: 0 },
  ]);
  assert.equal(osd.hasDiscrepancy, true);
  assert.equal(osd.nextStatus, "OSD_QUARANTINE");
  assert.equal(osd.shortageUnits, 4);
  assert.equal(osd.overageUnits, 2);
  assert.equal(osd.damagedUnits, 2);
});

test("last-mile multi-stop sequencer prioritizes promised delivery windows then corridor clustering", () => {
  const ordered = sequenceLastMileStops([
    { shipmentRef: "LG-3", recipientName: "C", address: "500 Oak St", city: "Lagos", windowEnd: "2026-12-19T18:00:00Z" },
    { shipmentRef: "LG-1", recipientName: "A", address: "120 Broad St", city: "Abuja", windowEnd: "2026-12-19T11:00:00Z" },
    { shipmentRef: "LG-2", recipientName: "B", address: "200 Allen Ave", city: "Lagos", windowEnd: "2026-12-19T15:00:00Z" },
  ]);
  assert.deepEqual(
    ordered.map((s) => [s.stopSequence, s.shipmentRef]),
    [
      [1, "LG-1"],
      [2, "LG-2"],
      [3, "LG-3"],
    ],
  );
});

test("LogisOps MCP server responds to initialize and tools/list with all 15 logistics tools", async () => {
  const initRes = await handleMcpJsonRpc("00000000-0000-0000-0000-000000000001", {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
  });
  assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, "logisops-mcp");

  const listRes = await handleMcpJsonRpc("00000000-0000-0000-0000-000000000001", {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  const tools = (listRes.result as { tools: unknown[] }).tools;
  assert.equal(tools.length, LOGISOPS_MCP_TOOLS.length);
  assert.equal(tools.length, 15);
});

test("cold-chain engine enforces zone putaway lock, thermal excursion alerts, FEFO, and pallet-day billing", () => {
  assert.equal(validateTemperatureZonePutaway("FROZEN", "FROZEN").allowed, true);
  assert.equal(validateTemperatureZonePutaway("FROZEN", "CHILLED").allowed, false);

  const okRead = evaluateTemperatureExcursion("FROZEN", -18.5);
  assert.equal(okRead.excursion, false);
  const badRead = evaluateTemperatureExcursion("FROZEN", -8.0);
  assert.equal(badRead.excursion, true);
  assert.equal(badRead.severity, "CRITICAL");

  const billing = computePalletDayCharge(
    { pallet_count: 10, pallet_day_rate_minor: 400, admitted_at: "2026-12-10T00:00:00Z" },
    new Date("2026-12-19T00:00:00Z"),
  );
  assert.equal(billing.daysHeld, 9);
  assert.equal(billing.palletDays, 90);
  assert.equal(billing.totalChargeMinor, 36000);

  const fefo = orderLotsByFefo([
    { id: "late", expires_at: "2027-03-01T00:00:00Z", admitted_at: "2026-12-01T00:00:00Z" },
    { id: "soon", expires_at: "2027-01-10T00:00:00Z", admitted_at: "2026-12-15T00:00:00Z" },
  ]);
  assert.equal(fefo[0].id, "soon");
});

test("FTL/Tank/Flatbed HOS guardrail enforces 11h/14h limits, DVIR OOS lock, hazmat, and tank wash", () => {
  const blocked = evaluateHosDispatchGuardrail({
    driveRemainingHours: 4,
    windowRemainingHours: 5,
    estimatedTransitHours: 6,
    hasOutOfServiceDvir: true,
    requiresHazmat: true,
    hazmatCertified: false,
    requiresTankWash: true,
    tankWashCertifiedAt: null,
  });
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.blockingReasons.length, 5);

  const cleared = evaluateHosDispatchGuardrail({
    driveRemainingHours: 9,
    windowRemainingHours: 11,
    estimatedTransitHours: 6,
    hasOutOfServiceDvir: false,
    requiresHazmat: true,
    hazmatCertified: true,
    requiresTankWash: true,
    tankWashCertifiedAt: new Date("2026-12-19T10:00:00Z").toISOString(),
    now: new Date("2026-12-19T12:00:00Z"),
  });
  assert.equal(cleared.eligible, true);
  assert.equal(cleared.blockingReasons.length, 0);
});

test("forwarding & LTL helpers generate PRO/MBL/HBL/AWB and screen Section 321 de minimis", () => {
  assert.match(generateProNumber("ODFL"), /^ODFL-\d{9}$/);
  const sea = generateMasterHouseNumbers("SEA", "MATS");
  assert.match(sea.masterNumber, /^MBL-MATS-/);
  assert.match(sea.houseNumber, /^HBL-MATS-/);
  const air = generateMasterHouseNumbers("AIR", "ATLA");
  assert.match(air.masterNumber, /^MAWB-ATLA-/);
  assert.match(air.houseNumber, /^HAWB-ATLA-/);

  assert.equal(evaluateSection321Eligibility({ declaredValueMinor: 65000, currency: "USD" }).eligible, true);
  assert.equal(evaluateSection321Eligibility({ declaredValueMinor: 95000, currency: "USD" }).eligible, false);
  assert.equal(
    evaluateSection321Eligibility({ declaredValueMinor: 50000, currency: "USD", isRestrictedCommodity: true }).eligible,
    false,
  );
});

test("Jitsu-grade last-mile geofence lock, POD QA, address validator, and 2-opt VRP route optimizer", async () => {
  // 1. Strict 150m Geofence Lock
  const inside = evaluateDeliveryGeofence({
    driverLat: 6.5244,
    driverLng: 3.3792,
    destLat: 6.5249,
    destLng: 3.3795,
  });
  assert.equal(inside.allowed, true);
  assert.equal(inside.status, "INSIDE_GEOFENCE");

  const blocked = evaluateDeliveryGeofence({
    driverLat: 6.5244,
    driverLng: 3.3792,
    destLat: 6.535,
    destLng: 3.39,
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.status, "OUTSIDE_GEOFENCE_BLOCKED");

  const overridden = evaluateDeliveryGeofence({
    driverLat: 6.5244,
    driverLng: 3.3792,
    destLat: 6.535,
    destLng: 3.39,
    overrideReason: "Gate security instructed drop-off at main guardhouse",
  });
  assert.equal(overridden.allowed, true);
  assert.equal(overridden.status, "OUTSIDE_GEOFENCE_OVERRIDDEN");

  // 2. POD Photo QA (structural + magic byte validation; Vision disabled for deterministic unit test)
  const badPhoto = await verifyPodPhotoQuality({
    bytes: Buffer.from("not-an-image"),
    contentType: "image/jpeg",
    enableVision: false,
  });
  assert.equal(badPhoto.accepted, false);

  const validJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4096, 0x11)]);
  const okPhoto = await verifyPodPhotoQuality({
    bytes: validJpeg,
    contentType: "image/jpeg",
    enableVision: false,
  });
  assert.equal(okPhoto.accepted, true);

  // 3. Pre-Dispatch Address Validation & Normalization
  const goodAddr = validateAndNormalizeAddress({
    address: "742 Evergreen Terrace Avenue",
    city: "Austin",
    state: "tx",
    postalCode: "78701",
    country: "US",
  });
  assert.equal(goodAddr.valid, true);
  assert.equal(goodAddr.normalized.address, "742 Evergreen Terrace Ave");
  assert.equal(goodAddr.normalized.state, "TX");

  const poBox = validateAndNormalizeAddress({
    address: "P.O. Box 1234",
    city: "Austin",
    state: "TX",
    postalCode: "78701",
    country: "US",
  });
  assert.equal(poBox.valid, false);

  const missingApt = validateAndNormalizeAddress({
    address: "100 Harbor View Apartments",
    city: "Seattle",
    state: "WA",
    postalCode: "98101",
    country: "US",
  });
  assert.ok(missingApt.issues.some((i) => i.includes("Multi-unit")));

  // 4. Coordinate-based Nearest-Neighbor + 2-Opt VRP Route Optimizer
  const vrpStops = sequenceLastMileStops(
    [
      { shipmentRef: "FAR", recipientName: "D", address: "Stop D", latitude: 40.78, longitude: -73.96 },
      { shipmentRef: "NEAR", recipientName: "A", address: "Stop A", latitude: 40.715, longitude: -74.005 },
      { shipmentRef: "MID2", recipientName: "C", address: "Stop C", latitude: 40.755, longitude: -73.98 },
      { shipmentRef: "MID1", recipientName: "B", address: "Stop B", latitude: 40.735, longitude: -73.995 },
    ],
    { lat: 40.71, lng: -74.01 },
  );
  assert.deepEqual(
    vrpStops.map((s) => s.shipmentRef),
    ["NEAR", "MID1", "MID2", "FAR"],
  );
  assert.ok(haversineDistanceMeters(40.71, -74.01, 40.715, -74.005) < 1000);
});
