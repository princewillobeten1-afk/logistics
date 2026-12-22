import assert from "node:assert/strict";
import test from "node:test";
import { planWarehouseAllocation, type WarehouseStockLine } from "./allocation";

const MULTI_HUB_STOCK: WarehouseStockLine[] = [
  {
    warehouse_id: "wh-chi-dry",
    warehouse: "CHI-DRY-01",
    city: "Chicago",
    dispatch_lead_hours: 4,
    handles_hazmat: false,
    handles_reefer: false,
    sku: "VAX-COLD-01",
    on_hand: 100,
    reserved: 10,
    available: 90,
  },
  {
    warehouse_id: "wh-chi-cold",
    warehouse: "CHI-COLD-01",
    city: "Chicago",
    dispatch_lead_hours: 6,
    handles_hazmat: false,
    handles_reefer: true,
    sku: "VAX-COLD-01",
    on_hand: 30,
    reserved: 5,
    available: 25,
  },
  {
    warehouse_id: "wh-dal-cold",
    warehouse: "DAL-COLD-01",
    city: "Dallas",
    dispatch_lead_hours: 8,
    handles_hazmat: false,
    handles_reefer: true,
    sku: "VAX-COLD-01",
    on_hand: 40,
    reserved: 0,
    available: 40,
  },
  {
    warehouse_id: "wh-hou-dry",
    warehouse: "HOU-DRY-01",
    city: "Houston",
    dispatch_lead_hours: 48,
    handles_hazmat: false,
    handles_reefer: false,
    sku: "CHEM-FLAM-3",
    on_hand: 50,
    reserved: 0,
    available: 50,
  },
  {
    warehouse_id: "wh-default",
    warehouse: "ATL-MAIN",
    city: "Atlanta",
    dispatch_lead_hours: 48,
    handles_hazmat: true,
    handles_reefer: true,
    sku: "DEFAULT",
    on_hand: 200,
    reserved: 0,
    available: 200,
  },
];

test("Warehouse Coordination: matches real SKU and prefers origin-city compliant warehouse", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const plan = planWarehouseAllocation({
    sku: "VAX-COLD-01",
    neededQty: 20,
    originCity: "Chicago",
    deadlineIso: "2026-12-24T12:00:00.000Z",
    reefer: true,
    primarySector: "COLD_CHAIN_WMS",
    stockRows: MULTI_HUB_STOCK,
    nowMs,
  });

  assert.equal(plan.blocked, false);
  assert.equal(plan.allocationMode, "WAREHOUSE_STOCK");
  assert.equal(plan.resolvedSku, "VAX-COLD-01");
  assert.equal(plan.reservations.length, 1);
  // Must pick CHI-COLD-01 (reefer-certified in Chicago), NEVER CHI-DRY-01
  assert.equal(plan.reservations[0].warehouse, "CHI-COLD-01");
  assert.equal(plan.reservations[0].quantity, 20);
  assert.equal(plan.leadTimeWarning, null);
});

test("Warehouse Coordination: strictly blocks HAZMAT when stock exists only in uncertified warehouse", () => {
  const plan = planWarehouseAllocation({
    sku: "CHEM-FLAM-3",
    neededQty: 10,
    originCity: "Houston",
    hazmat: true,
    primarySector: "ECOMMERCE_FULFILLMENT_3PL",
    stockRows: MULTI_HUB_STOCK,
  });

  assert.equal(plan.blocked, true);
  assert.equal(plan.blockKind, "HANDLING_COMPLIANCE_BLOCK");
  assert.ok(plan.blockReason?.includes("HAZMAT-certified"));
  assert.equal(plan.reservations.length, 0);
});

test("Warehouse Coordination: strictly blocks REEFER when only ambient warehouses hold stock", () => {
  const ambientOnly: WarehouseStockLine[] = [
    {
      warehouse_id: "wh-1",
      warehouse: "LAG-DRY-01",
      city: "Lagos",
      dispatch_lead_hours: 4,
      handles_hazmat: false,
      handles_reefer: false,
      sku: "FROZEN-FISH",
      on_hand: 50,
      reserved: 0,
      available: 50,
    },
  ];
  const plan = planWarehouseAllocation({
    sku: "FROZEN-FISH",
    neededQty: 5,
    originCity: "Lagos",
    reefer: true,
    primarySector: "COLD_CHAIN_WMS",
    stockRows: ambientOnly,
  });

  assert.equal(plan.blocked, true);
  assert.equal(plan.blockKind, "HANDLING_COMPLIANCE_BLOCK");
  assert.ok(plan.blockReason?.includes("REEFER"));
});

test("Warehouse Coordination: splits across 2 compliant warehouses and detects shortfall cleanly", () => {
  // CHI-COLD-01 has 25, DAL-COLD-01 has 40 -> 50 units splits 25 + 25
  const split = planWarehouseAllocation({
    sku: "VAX-COLD-01",
    neededQty: 50,
    originCity: "Chicago",
    reefer: true,
    primarySector: "COLD_CHAIN_WMS",
    stockRows: MULTI_HUB_STOCK,
  });
  assert.equal(split.blocked, false);
  assert.equal(split.reservations.length, 2);
  assert.equal(split.reservations[0].warehouse, "CHI-COLD-01");
  assert.equal(split.reservations[0].quantity, 25);
  assert.equal(split.reservations[1].warehouse, "DAL-COLD-01");
  assert.equal(split.reservations[1].quantity, 25);

  // Requesting 80 units exceeds combined compliant stock (65) -> ALLOCATION_SHORT
  const short = planWarehouseAllocation({
    sku: "VAX-COLD-01",
    neededQty: 80,
    originCity: "Chicago",
    reefer: true,
    primarySector: "COLD_CHAIN_WMS",
    stockRows: MULTI_HUB_STOCK,
  });
  assert.equal(short.blocked, true);
  assert.equal(short.blockKind, "ALLOCATION_SHORT");
  assert.equal(short.totalAvailableCompliant, 65);
});

test("Warehouse Coordination: warns when warehouse dispatch lead time exceeds remaining deadline", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const plan = planWarehouseAllocation({
    sku: "DEFAULT",
    neededQty: 10,
    originCity: "Atlanta",
    deadlineIso: "2026-12-23T00:00:00.000Z", // +12h vs 48h ATL-MAIN lead time
    primarySector: "ECOMMERCE_FULFILLMENT_3PL",
    stockRows: MULTI_HUB_STOCK,
    nowMs,
  });

  assert.equal(plan.blocked, false);
  assert.ok(plan.leadTimeWarning?.includes("48h"));
});

test("Warehouse Coordination: non-warehouse broker/carrier cleanly stages DIRECT_SHIPPER_PICKUP when no warehouse stock exists", () => {
  const plan = planWarehouseAllocation({
    sku: "PALLET-LOAD-99",
    neededQty: 12,
    originCity: "Dallas",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    stockRows: [],
  });

  assert.equal(plan.blocked, false);
  assert.equal(plan.allocationMode, "DIRECT_SHIPPER_PICKUP");
  assert.equal(plan.reservations.length, 0);
});
