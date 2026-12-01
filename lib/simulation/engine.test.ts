import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_SIMULATION_SUITES,
  runFullLogisticsSimulation,
  runSimulatedReplayInOrg,
  seedFictionalCompanyIntoOrg,
} from "./engine";
import { FICTIONAL_COMPANY_PRESETS, REPLAY_SCENARIOS } from "./fixtures";
import { identityQuery, purgeSimulationOrg, runWithOrgScope } from "../db";
import { diagnoseFailure } from "../qa/diagnostics";
import { listShipments } from "../queries";
import { listVoiceCalls } from "../voice-agent";

test("fictional company presets and replay scenarios are complete and self-contained", () => {
  const presets = Object.values(FICTIONAL_COMPANY_PRESETS);
  assert.equal(presets.length, 3);
  for (const preset of presets) {
    assert.ok(preset.warehouses.length >= 3);
    assert.ok(preset.carriers.length >= 2);
    assert.ok(preset.vehicles.length >= 2);
    assert.ok(preset.customers.length >= 3);
    assert.ok(preset.orders.length >= 3);
  }
  assert.equal(Object.keys(REPLAY_SCENARIOS).length, 6);
});

test("full 9-suite logistics simulation passes 100% without external company integrations", async () => {
  const report = await runFullLogisticsSimulation({
    suites: ALL_SIMULATION_SUITES,
    actorEmail: "test-sim@logisops.local",
  });

  assert.equal(report.suites.length, 9);
  assert.equal(
    report.failedChecks,
    0,
    `Expected 0 failed checks, got failures: ${JSON.stringify(
      report.suites.flatMap((s) => s.checks.filter((c) => !c.passed)),
    )}`,
  );
  assert.equal(report.passedChecks, report.totalChecks);
  assert.ok(report.totalChecks >= 22);
  assert.ok(Array.isArray(report.fixRecommendations));
  assert.equal(report.fixRecommendations.length, 0);
});

test("diagnostic engine returns actionable recommendations, fix steps, and likely files for key platform failures", () => {
  const prematureBooking = diagnoseFailure({
    title: "Strict 4-field booking gate — zero premature orders",
    category: "REGRESSION",
    errorMessage: "Premature order created before origin/destination/cargo/weight were provided",
  });
  assert.ok(prematureBooking.recommendation.length > 20);
  assert.ok(prematureBooking.fixSteps.length >= 2);
  assert.ok(prematureBooking.likelyFiles.some((f) => f.includes("autonomous.ts")));

  const wordingLeak = diagnoseFailure({
    title: "Customer-facing terminology hygiene",
    category: "REGRESSION",
    errorMessage: "Reply leaked internal label 'Orchestrator Agent' to customer",
  });
  assert.ok(wordingLeak.recommendation.toLowerCase().includes("team"));
  assert.ok(wordingLeak.fixSteps.length >= 2);

  const ssrFailure = diagnoseFailure({
    title: "Authenticated workspace route /shipments returns HTTP 200",
    category: "BROWSER_UX",
    errorMessage: "GET /shipments returned HTTP 500 (Application error)",
  });
  assert.ok(ssrFailure.recommendation.length > 20);
  assert.ok(ssrFailure.fixSteps.length >= 2);
  assert.ok(ssrFailure.likelyFiles.length >= 1);

  const tenantLeak = diagnoseFailure({
    title: "Cross-tenant shipment read isolation",
    category: "SECURITY",
    errorMessage: "Cross-tenant org_id isolation leak detected",
  });
  assert.ok(tenantLeak.recommendation.length > 20);
  assert.ok(tenantLeak.fixSteps.length >= 2);
  assert.ok(tenantLeak.likelyFiles.some((f) => f.includes("db.ts") || f.includes("queries")));
});

test("workspace seeder and interactive API/voice replays execute cleanly in a scoped tenant", async () => {
  const rows = await identityQuery<{ id: string }>(
    `INSERT INTO organisations (name, slug) VALUES ($1, $2) RETURNING id`,
    ["Simulation Unit Tenant", `sim-sandbox-unit-${Date.now()}`],
  );
  const orgId = rows[0]?.id;
  assert.ok(orgId);

  try {
    const seeded = await seedFictionalCompanyIntoOrg(
      orgId,
      "pacifica-3pl",
      "ops@pacifica.example",
    );
    assert.equal(seeded.ok, true);
    assert.equal(seeded.counts.warehouses, 3);
    assert.ok(seeded.counts.shipments >= 3);
    assert.ok(seeded.counts.voiceCalls >= 2);

    const replay = await runSimulatedReplayInOrg({
      orgId,
      orgName: "Pacifica 3PL",
      scenarioId: "storefront_order_json",
      actorEmail: "ops@pacifica.example",
      testDuplicateReplay: true,
    });
    assert.equal(replay.ok, true);
    assert.equal(replay.hmacVerified, true);
    assert.equal(replay.duplicateSkipped, true);
    assert.ok(replay.shipmentReference);

    const voiceReplay = await runSimulatedReplayInOrg({
      orgId,
      orgName: "Pacifica 3PL",
      scenarioId: "twilio_inbound_voice",
      actorEmail: "ops@pacifica.example",
    });
    assert.equal(voiceReplay.ok, true);
    assert.equal(voiceReplay.hmacVerified, true);
    assert.equal(voiceReplay.status, "COMPLETED");

    const shipments = await runWithOrgScope(orgId, () => listShipments());
    assert.ok(shipments.length >= 4);
    const calls = await listVoiceCalls(orgId, 20);
    assert.ok(calls.length >= 3);
  } finally {
    await purgeSimulationOrg(orgId);
  }
});
