import assert from "node:assert/strict";
import test from "node:test";
import type { CarrierRateRecord } from "@/lib/rates/store";
import { evaluateCarrierSelection, type CarrierCandidate } from "./selection";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");

const SAMPLE_RATES: CarrierRateRecord[] = [
  {
    id: "rate-c1",
    carrier_id: "c1",
    carrier_name: "Shady Broker Express",
    mode: "ROAD",
    origin_region: "Chicago",
    destination_region: "Dallas",
    basis: "FLAT",
    amount_minor: 180_000, // $1,800 cheapest
    currency: "USD",
    min_charge_minor: null,
    transit_hours: 24,
    valid_from: "2026-01-01T00:00:00Z",
    valid_to: null,
    contracted: true,
    created_at: "2026-01-01T00:00:00Z",
  },
  {
    id: "rate-c2",
    carrier_id: "c2",
    carrier_name: "Heartland Vetted FTL",
    mode: "ROAD",
    origin_region: "Chicago",
    destination_region: "Dallas",
    basis: "FLAT",
    amount_minor: 215_000, // $2,150 contracted
    currency: "USD",
    min_charge_minor: null,
    transit_hours: 26,
    valid_from: "2026-01-01T00:00:00Z",
    valid_to: null,
    contracted: true,
    created_at: "2026-01-01T00:00:00Z",
  },
];

test("Carrier Management: prices from real contracted rate cards and scores via canonical 6-factor model", () => {
  const carriers: CarrierCandidate[] = [
    {
      id: "c2",
      code: "HRT-FTL",
      name: "Heartland Vetted FTL",
      modes: ["ROAD"],
      approved: true,
      on_time_rate: 0.97,
      damage_rate: 0.005,
      availability_rate: 0.95,
      service_score: 0.96,
      shipments_count: 180,
      authority_type: "MOTOR_CARRIER",
      authority_status: "ACTIVE",
      coi_expires_at: "2027-06-01T00:00:00Z",
      verified_email_domain: "heartlandftl.com",
    },
  ];

  const res = evaluateCarrierSelection({
    carriers,
    rates: SAMPLE_RATES,
    mode: "ROAD",
    originCity: "Chicago",
    destinationCity: "Dallas",
    estimatedCostMinor: 250_000,
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Northstar Brokerage",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "BOOKED");
  assert.equal(res.carrierCode, "HRT-FTL");
  assert.equal(res.finalAmountMinor, 215_000); // real contracted rate, not synthetic multiplier
  assert.equal(res.winner?.rateSource, "CONTRACTED");
  assert.equal(res.disqualifiedFraudCount, 0);
});

test("Carrier Management: disqualifies fraud-blocked cheapest carrier and cascades automatically to clean vetted carrier", () => {
  const carriers: CarrierCandidate[] = [
    {
      id: "c1",
      code: "SHADY-1",
      name: "Shady Broker Express",
      modes: ["ROAD"],
      approved: true,
      on_time_rate: 0.95,
      authority_type: "BROKER",
      authority_status: "REVOKED",
      coi_expires_at: "2025-01-01T00:00:00Z", // expired
    },
    {
      id: "c2",
      code: "HRT-FTL",
      name: "Heartland Vetted FTL",
      modes: ["ROAD"],
      approved: true,
      on_time_rate: 0.96,
      authority_type: "MOTOR_CARRIER",
      authority_status: "ACTIVE",
      coi_expires_at: "2027-06-01T00:00:00Z",
      verified_email_domain: "heartlandftl.com",
    },
  ];

  const res = evaluateCarrierSelection({
    carriers,
    rates: SAMPLE_RATES,
    mode: "ROAD",
    originCity: "Chicago",
    destinationCity: "Dallas",
    estimatedCostMinor: 250_000,
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Northstar Brokerage",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "BOOKED");
  assert.equal(res.carrierCode, "HRT-FTL");
  assert.equal(res.disqualifiedFraudCount, 1);
  assert.equal(res.quotes.find((q) => q.carrier.code === "SHADY-1")?.fraudBlocked, true);
  assert.equal(res.quotes.find((q) => q.carrier.code === "HRT-FTL")?.selected, true);
});

test("Carrier Management: holds in AWAITING_APPROVAL when every matching carrier is fraud-blocked", () => {
  const carriers: CarrierCandidate[] = [
    {
      id: "c1",
      code: "SHADY-1",
      name: "Shady Broker Express",
      modes: ["ROAD"],
      approved: true,
      authority_type: "BROKER",
      authority_status: "REVOKED",
      coi_expires_at: "2025-01-01T00:00:00Z",
    },
  ];

  const res = evaluateCarrierSelection({
    carriers,
    rates: SAMPLE_RATES,
    mode: "ROAD",
    estimatedCostMinor: 200_000,
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Northstar Brokerage",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "AWAITING_APPROVAL");
  assert.equal(res.disqualifiedFraudCount, 1);
  assert.ok(res.approvalReason?.includes("Anti-double-brokering hold"));
});

test("Carrier Management: strict mode filtering never books AIR shipment onto ROAD-only carriers", () => {
  const roadOnlyCarriers: CarrierCandidate[] = [
    {
      id: "c2",
      code: "HRT-FTL",
      name: "Heartland Vetted FTL",
      modes: ["ROAD"],
      approved: true,
    },
  ];

  const res = evaluateCarrierSelection({
    carriers: roadOnlyCarriers,
    mode: "AIR",
    estimatedCostMinor: 300_000,
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Global Air Forwarders",
    primarySector: "GLOBAL_FORWARDER_MARITIME",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "AWAITING_APPROVAL");
  assert.equal(res.quotes.length, 0);
  assert.ok(res.approvalReason?.includes("No active AIR-compliant external carrier"));
});

test("Carrier Management: asset-based fleet uses connected business name instead of generic platform fleet", () => {
  const res = evaluateCarrierSelection({
    carriers: [],
    mode: "ROAD",
    estimatedCostMinor: 150_000,
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Midwest FTL Freight",
    primarySector: "FTL_SPECIALIZED_FLEET",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "BOOKED");
  assert.equal(res.usedOwnedFleetFallback, true);
  assert.equal(res.carrierName, "Midwest FTL Freight Fleet");
  assert.equal(res.carrierCode, "OWNED-FLEET");
});

test("Carrier Management: holds in AWAITING_APPROVAL when quote exceeds autonomous spend cap", () => {
  const carriers: CarrierCandidate[] = [
    {
      id: "c2",
      code: "HRT-FTL",
      name: "Heartland Vetted FTL",
      modes: ["ROAD"],
      approved: true,
    },
  ];

  const res = evaluateCarrierSelection({
    carriers,
    mode: "ROAD",
    estimatedCostMinor: 750_000, // $7,500 > $5,000 cap
    currency: "USD",
    autoSpendCapMinor: 500_000,
    companyName: "Northstar Brokerage",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    nowMs: NOW_MS,
  });

  assert.equal(res.decision, "AWAITING_APPROVAL");
  assert.ok(res.approvalReason?.includes("exceeds autonomous spend cap"));
});
