import assert from "node:assert/strict";
import test from "node:test";
import { computeExecutiveKpiScorecard, getSectorTargetOtdPct } from "./kpi";

test("Logistics Analytics: computes exact OTIF %, exception rate, CO2e intensity, and sector OTD target", () => {
  assert.equal(getSectorTargetOtdPct("REGIONAL_LAST_MILE"), 98);
  assert.equal(getSectorTargetOtdPct("FTL_SPECIALIZED_FLEET"), 95);
  assert.equal(getSectorTargetOtdPct("GLOBAL_FORWARDER_MARITIME"), 90);

  const scorecard = computeExecutiveKpiScorecard({
    primarySector: "FTL_SPECIALIZED_FLEET",
    shipments: [
      { state: "DELIVERED", mode: "ROAD", distanceKm: 1000, co2eKg: 100, costMinor: 200_000, meetsDeadline: true },
      { state: "CLOSED", mode: "ROAD", distanceKm: 500, co2eKg: 50, costMinor: 100_000, meetsDeadline: true },
      { state: "DELIVERED", mode: "ROAD", distanceKm: 500, co2eKg: 50, costMinor: 120_000, meetsDeadline: false },
      { state: "EXCEPTION", mode: "AIR", distanceKm: 2000, co2eKg: 600, costMinor: 400_000, meetsDeadline: false },
    ],
  });

  assert.equal(scorecard.totalShipments, 4);
  assert.equal(scorecard.deliveredCount, 3);
  assert.equal(scorecard.exceptionCount, 1);
  assert.equal(scorecard.exceptionRatePct, 25);
  assert.equal(scorecard.onTimeDeliveryPct, 66.7);
  assert.equal(scorecard.otdStatus, "BELOW_TARGET");
  assert.equal(scorecard.totalDistanceKm, 4000);
  assert.equal(scorecard.totalCo2eKg, 800);
  assert.equal(scorecard.co2eGramsPerKm, 200);
  assert.equal(scorecard.avgCostMinor, 205_000);
  assert.equal(scorecard.modeBreakdown.ROAD.pct, 75);
  assert.equal(scorecard.modeBreakdown.AIR.pct, 25);
});
