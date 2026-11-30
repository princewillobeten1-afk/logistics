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

test("full 6-suite logistics simulation passes 100% without external company integrations", async () => {
  const report = await runFullLogisticsSimulation({
    suites: ALL_SIMULATION_SUITES,
    actorEmail: "test-sim@logisops.local",
  });

  assert.equal(report.suites.length, 6);
  assert.equal(
    report.failedChecks,
    0,
    `Expected 0 failed checks, got failures: ${JSON.stringify(
      report.suites.flatMap((s) => s.checks.filter((c) => !c.passed)),
    )}`,
  );
  assert.equal(report.passedChecks, report.totalChecks);
  assert.ok(report.totalChecks >= 18);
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
