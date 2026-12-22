import assert from "node:assert/strict";
import test from "node:test";
import type { ProductRecord } from "@/lib/catalog/store";
import { calculateShipmentPlan } from "@/lib/planning";
import {
  computeOrderDedupFingerprint,
  validateAndEnrichOrderIntake,
} from "./validation";

const SAMPLE_CATALOG: ProductRecord[] = [
  {
    id: "p1",
    sku: "VAX-COLD-01",
    name: "Pharma Vaccine Carton",
    description: "Temperature controlled biologics 2-8C",
    weight_kg: 12.5,
    length_cm: 50,
    width_cm: 40,
    height_cm: 30,
    hazmat_class: null,
    un_number: null,
    temp_min_c: 2,
    temp_max_c: 8,
    fragile: true,
    oversized: false,
    stackable: false,
    volumetric_weight_kg: 12,
    chargeable_weight_kg: 12.5,
  },
  {
    id: "p2",
    sku: "CHEM-FLAM-3",
    name: "Industrial Solvent Drum",
    description: "Class 3 flammable liquid",
    weight_kg: 210,
    length_cm: 60,
    width_cm: 60,
    height_cm: 90,
    hazmat_class: "3",
    un_number: "UN1203",
    temp_min_c: null,
    temp_max_c: null,
    fragile: false,
    oversized: false,
    stackable: true,
    volumetric_weight_kg: 64.8,
    chargeable_weight_kg: 210,
  },
];

test("Order Management: matches workspace SKU catalog to enrich weight, volume, and cold-chain reefer flag", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const businessContext = {
    companyName: "ArcticLine Cold Chain",
    primarySector: "COLD_CHAIN_WMS",
    allowedModes: ["ROAD" as const, "AIR" as const],
    defaultCurrency: "USD",
    defaultSlaHours: 48,
  };
  const planEstimate = calculateShipmentPlan({
    originCity: "Chicago",
    destinationCity: "Dallas",
    preferredMode: "ROAD",
    nowMs,
    businessContext,
  });

  const res = validateAndEnrichOrderIntake({
    orderInput: {
      customerName: "BioHealth Labs",
      originCity: "Chicago",
      destinationCity: "Dallas",
      cargoDescription: "20 cartons Pharma Vaccine Carton",
      quantity: 20,
      weightKg: null,
    },
    planEstimate,
    businessContext,
    catalog: SAMPLE_CATALOG,
    nowMs,
  });

  assert.equal(res.valid, true);
  assert.equal(res.stage, "VALIDATED");
  assert.equal(res.matchedSku, "VAX-COLD-01");
  assert.equal(res.resolvedWeightKg, 250); // 12.5 * 20
  assert.equal(res.weightEstimated, false);
  assert.equal(res.resolvedReefer, true);
  assert.equal(res.resolvedHazmat, false);
  assert.ok(res.resolvedVolumeCbm && res.resolvedVolumeCbm > 1.1 && res.resolvedVolumeCbm < 1.3);
});

test("Order Management: auto-detects HAZMAT class and UN number from SKU catalog", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const businessContext = {
    companyName: "Apex Chemical Haulage",
    primarySector: "FTL_SPECIALIZED_FLEET",
    allowedModes: ["ROAD" as const],
    defaultCurrency: "USD",
    defaultSlaHours: 72,
  };
  const planEstimate = calculateShipmentPlan({
    originCity: "Houston",
    destinationCity: "Atlanta",
    weightKg: 840,
    nowMs,
    businessContext,
  });

  const res = validateAndEnrichOrderIntake({
    orderInput: {
      customerName: "Gulf Petrochem",
      originCity: "Houston",
      destinationCity: "Atlanta",
      cargoDescription: "4x CHEM-FLAM-3 drums",
      quantity: 4,
      weightKg: 840,
    },
    planEstimate,
    businessContext,
    catalog: SAMPLE_CATALOG,
    nowMs,
  });

  assert.equal(res.valid, true);
  assert.equal(res.matchedSku, "CHEM-FLAM-3");
  assert.equal(res.resolvedHazmat, true);
  assert.ok(res.complianceWarnings.some((w) => w.includes("HAZMAT") && w.includes("UN1203")));
});

test("Order Management: holds out-of-scope corridor in NEEDS_INFO for domestic ROAD-only business", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const businessContext = {
    companyName: "NaijaSwift Courier",
    primarySector: "REGIONAL_LAST_MILE",
    allowedModes: ["ROAD" as const],
    defaultCurrency: "NGN",
    defaultSlaHours: 24,
  };
  const planEstimate = calculateShipmentPlan({
    originCity: "Lagos",
    destinationCity: "London",
    weightKg: 40,
    preferredMode: "ROAD",
    nowMs,
    businessContext,
  });

  const res = validateAndEnrichOrderIntake({
    orderInput: {
      customerName: "Adaeze",
      originCity: "Lagos",
      destinationCity: "London",
      cargoDescription: "Fashion textiles",
      weightKg: 40,
      quantity: 2,
    },
    planEstimate,
    businessContext,
    catalog: [],
    nowMs,
  });

  assert.equal(res.valid, false);
  assert.equal(res.stage, "NEEDS_INFO");
  assert.ok(res.blockingReasons.some((r) => r.includes("intercontinental")));
});

test("Order Management: holds past deadline or missing cities cleanly in NEEDS_INFO", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const planEstimate = calculateShipmentPlan({
    originCity: "Lagos",
    destinationCity: "",
    weightKg: 100,
    deadlineIso: "2026-12-20T12:00:00.000Z", // in the past
    nowMs,
  });

  const res = validateAndEnrichOrderIntake({
    orderInput: {
      customerName: "Chidi",
      originCity: "Lagos",
      destinationCity: "",
      cargoDescription: "Spare parts",
      weightKg: 100,
      deadlineIso: "2026-12-20T12:00:00.000Z",
    },
    planEstimate,
    nowMs,
  });

  assert.equal(res.valid, false);
  assert.equal(res.stage, "NEEDS_INFO");
  assert.ok(res.blockingReasons.some((r) => r.includes("destination")));
  assert.ok(res.blockingReasons.some((r) => r.includes("in the past")));
});

test("Order Management: schedules DOC_CUTOFF and ISF 10+2 for SEA ocean shipments and warns on missing HS/Incoterm", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const businessContext = {
    companyName: "Atlantic Forwarding",
    primarySector: "GLOBAL_FORWARDER_MARITIME",
    allowedModes: ["SEA" as const, "AIR" as const],
    defaultCurrency: "USD",
    defaultSlaHours: 480,
  };
  const planEstimate = calculateShipmentPlan({
    originCity: "Lagos",
    destinationCity: "Rotterdam",
    weightKg: 14_000,
    preferredMode: "SEA",
    nowMs,
    businessContext,
  });

  const res = validateAndEnrichOrderIntake({
    orderInput: {
      customerName: "EuroAgro Imports",
      originCity: "Lagos",
      destinationCity: "Rotterdam",
      cargoDescription: "1x 40ft container cocoa beans",
      weightKg: 14_000,
      quantity: 1,
      preferredMode: "SEA",
    },
    planEstimate,
    businessContext,
    nowMs,
  });

  assert.equal(res.valid, true);
  assert.equal(res.isCrossBorder, true);
  assert.equal(res.shouldScheduleDocCutoff, true);
  assert.equal(res.shouldScheduleIsfCutoff, true);
  assert.ok(res.complianceWarnings.some((w) => w.includes("HS Code")));
  assert.ok(res.complianceWarnings.some((w) => w.includes("Incoterm")));
});

test("Order Management: duplicate fingerprint is deterministic for identical submissions and distinct for changes", () => {
  const fp1 = computeOrderDedupFingerprint({
    customerName: "Acme Corp",
    originCity: "Chicago",
    destinationCity: "Dallas",
    cargoDescription: "Electronics pallets",
    weightKg: 500,
    quantity: 5,
  });
  const fp2 = computeOrderDedupFingerprint({
    customerName: " acme corp ",
    originCity: "CHICAGO",
    destinationCity: "dallas",
    cargoDescription: "Electronics pallets",
    weightKg: 500,
    quantity: 5,
  });
  const fp3 = computeOrderDedupFingerprint({
    customerName: "Acme Corp",
    originCity: "Chicago",
    destinationCity: "Dallas",
    cargoDescription: "Electronics pallets",
    weightKg: 600,
    quantity: 5,
  });

  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fp3);
});
