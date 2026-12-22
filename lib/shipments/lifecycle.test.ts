import assert from "node:assert/strict";
import test from "node:test";
import {
  auditShipmentReadiness,
  evaluateShipmentTransition,
  getRequiredClosingDocumentsForSector,
} from "./lifecycle";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");

test("Shipment Management: blocks illegal lifecycle state jumps (DRAFT -> DELIVERED, PLANNED -> CLOSED)", () => {
  const res1 = evaluateShipmentTransition({ currentState: "DRAFT" }, "DELIVERED");
  assert.equal(res1.allowed, false);
  assert.ok(res1.blockingReasons.some((r) => r.includes("Illegal lifecycle transition")));

  const res2 = evaluateShipmentTransition({ currentState: "PLANNED" }, "CLOSED");
  assert.equal(res2.allowed, false);
  assert.ok(res2.blockingReasons.some((r) => r.includes("Illegal lifecycle transition")));
});

test("Shipment Management: enforces customs clearance gate on cross-border IN_TRANSIT -> DELIVERED", () => {
  const held = evaluateShipmentTransition(
    {
      currentState: "IN_TRANSIT",
      primarySector: "GLOBAL_FORWARDER_MARITIME",
      customsRequired: true,
      customs: [{ state: "HELD" }],
    },
    "DELIVERED",
  );
  assert.equal(held.allowed, false);
  assert.ok(held.blockingReasons.some((r) => r.includes("CUSTOMS_HOLD")));

  const cleared = evaluateShipmentTransition(
    {
      currentState: "IN_TRANSIT",
      primarySector: "GLOBAL_FORWARDER_MARITIME",
      customsRequired: true,
      customs: [{ state: "CLEARED" }],
    },
    "DELIVERED",
  );
  assert.equal(cleared.allowed, true);
});

test("Shipment Management: blocks DELIVERED -> CLOSED without verified POD or with open HIGH exception", () => {
  const noPod = evaluateShipmentTransition(
    {
      currentState: "DELIVERED",
      primarySector: "FTL_SPECIALIZED_FLEET",
      documents: [{ kind: "POD", verified: false }],
      exceptions: [],
    },
    "CLOSED",
  );
  assert.equal(noPod.allowed, false);
  assert.ok(noPod.blockingReasons.some((r) => r.includes("POD_REQUIRED")));

  const openExc = evaluateShipmentTransition(
    {
      currentState: "DELIVERED",
      primarySector: "FTL_SPECIALIZED_FLEET",
      documents: [
        { kind: "BOL", verified: true },
        { kind: "POD", verified: true },
      ],
      exceptions: [{ kind: "CARGO_DAMAGE", severity: "HIGH", state: "OPEN" }],
    },
    "CLOSED",
  );
  assert.equal(openExc.allowed, false);
  assert.ok(openExc.blockingReasons.some((r) => r.includes("OPEN_SEVERE_EXCEPTIONS")));

  const ready = evaluateShipmentTransition(
    {
      currentState: "DELIVERED",
      primarySector: "FTL_SPECIALIZED_FLEET",
      documents: [
        { kind: "BOL", verified: true },
        { kind: "POD", verified: true },
      ],
      exceptions: [{ kind: "CARGO_DAMAGE", severity: "HIGH", state: "RESOLVED" }],
    },
    "CLOSED",
  );
  assert.equal(ready.allowed, true);
});

test("Shipment Management: blocks closing COLD_CHAIN_WMS shipment with unresolved temperature excursion", () => {
  const coldBlocked = evaluateShipmentTransition(
    {
      currentState: "DELIVERED",
      primarySector: "COLD_CHAIN_WMS",
      documents: [
        { kind: "BOL", verified: true },
        { kind: "POD", verified: true },
      ],
      exceptions: [{ kind: "TEMPERATURE_EXCURSION", severity: "MEDIUM", state: "OPEN" }],
    },
    "CLOSED",
  );
  assert.equal(coldBlocked.allowed, false);
  assert.ok(coldBlocked.blockingReasons.some((r) => r.includes("COLD_CHAIN_EXCURSION_OPEN")));
});

test("Shipment Management: surfaces OVERDUE and <4h CRITICAL cutoffs before BOOKED -> IN_TRANSIT", () => {
  const overdue = evaluateShipmentTransition(
    {
      currentState: "BOOKED",
      primarySector: "GLOBAL_FORWARDER_MARITIME",
      cutoffs: [{ kind: "ISF_10_2", dueAt: "2026-12-22T09:00:00.000Z" }], // 3h overdue
      nowMs: NOW_MS,
    },
    "IN_TRANSIT",
  );
  assert.equal(overdue.allowed, false);
  assert.ok(overdue.blockingReasons.some((r) => r.includes("OVERDUE_CUTOFF")));

  const criticalWarn = auditShipmentReadiness("LG-500", {
    currentState: "BOOKED",
    primarySector: "GLOBAL_FORWARDER_MARITIME",
    cutoffs: [{ kind: "DOC_CUTOFF", dueAt: "2026-12-22T14:30:00.000Z" }], // 2.5h left
    nowMs: NOW_MS,
  });
  assert.equal(criticalWarn.readyForNextMilestone, true);
  assert.ok(criticalWarn.warnings.some((w) => w.includes("CRITICAL_CUTOFF")));
});

test("Shipment Management: enforces sector-specific closing document checklists", () => {
  assert.deepEqual(getRequiredClosingDocumentsForSector("REGIONAL_LAST_MILE", false), ["POD"]);
  assert.deepEqual(getRequiredClosingDocumentsForSector("FTL_SPECIALIZED_FLEET", false), ["BOL", "POD"]);
  assert.deepEqual(getRequiredClosingDocumentsForSector("GLOBAL_FORWARDER_MARITIME", true), [
    "BOL_OR_AWB",
    "COMMERCIAL_INVOICE",
    "CUSTOMS_DECLARATION",
    "POD",
  ]);
});
