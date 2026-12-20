import test from "node:test";
import assert from "node:assert/strict";
import { summarizeTradeIntelligenceRisks } from "./store";

test("summarizeTradeIntelligenceRisks flags low customs LPI, high tariffs, and schedule variability", () => {
  const risky = summarizeTradeIntelligenceRisks({
    query: "Nigeria",
    matchedEntity: "Nigeria",
    lpiOverall: { value: 2.6, period: "2023" },
    lpiCustoms: { value: 2.3, period: "2023" },
    lpiTimeliness: { value: 2.8, period: "2023" },
    lpiInfrastructure: { value: 2.4, period: "2023" },
    appliedTariffMeanPct: { value: 12.4, period: "2022" },
    containerPortTrafficTeu: { value: 1650000, period: "2023" },
    airFreightMtKm: null,
    linerShippingConnectivity: null,
    portWatchHighlights: [],
  });
  assert.ok(risky.some((n) => n.includes("customs clearance friction")));
  assert.ok(risky.some((n) => n.includes("Schedule variability warning")));
  assert.ok(risky.some((n) => n.includes("High import duty environment")));
  assert.ok(risky.some((n) => n.includes("1,650,000 TEU")));

  const smooth = summarizeTradeIntelligenceRisks({
    query: "Singapore",
    matchedEntity: "Singapore",
    lpiOverall: { value: 4.3, period: "2023" },
    lpiCustoms: { value: 4.2, period: "2023" },
    lpiTimeliness: { value: 4.3, period: "2023" },
    lpiInfrastructure: { value: 4.6, period: "2023" },
    appliedTariffMeanPct: { value: 0.1, period: "2022" },
    containerPortTrafficTeu: null,
    airFreightMtKm: null,
    linerShippingConnectivity: null,
    portWatchHighlights: [],
  });
  assert.ok(smooth.some((n) => n.includes("Strong customs clearance efficiency")));
  assert.equal(smooth.some((n) => n.includes("High import duty")), false);
});
