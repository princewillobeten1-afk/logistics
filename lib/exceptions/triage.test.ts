import assert from "node:assert/strict";
import test from "node:test";
import { triageException } from "./triage";

test("Exception Resolution: autonomously resolves standard FTL SILENT_CARRIER via voice-agent", () => {
  const res = triageException({
    kind: "SILENT_CARRIER",
    severity: "MEDIUM",
    primarySector: "FTL_SPECIALIZED_FLEET",
    maxAutoSpendMinor: 500_000,
  });

  assert.equal(res.autonomyDecision, "AUTONOMOUS_RESOLVE");
  assert.equal(res.requiresHumanApproval, false);
  assert.equal(res.targetSpecialistAgent, "voice-agent");
});

test("Exception Resolution: always escalates COLD_CHAIN_WMS thermal excursions and silent cold-chain loads", () => {
  const excursion = triageException({
    kind: "TEMPERATURE_EXCURSION",
    severity: "HIGH",
    primarySector: "COLD_CHAIN_WMS",
  });
  assert.equal(excursion.autonomyDecision, "ESCALATE_HUMAN");
  assert.equal(excursion.requiresHumanApproval, true);
  assert.ok(excursion.escalationReason?.includes("Cold-chain"));

  const silentCold = triageException({
    kind: "SILENT_CARRIER",
    severity: "MEDIUM",
    primarySector: "COLD_CHAIN_WMS",
  });
  assert.equal(silentCold.autonomyDecision, "ESCALATE_HUMAN");
});

test("Exception Resolution: hard-escalates hazmat compliance blocks, fraud risk, and customs holds", () => {
  for (const kind of ["HANDLING_COMPLIANCE_BLOCK", "FRAUD_RISK", "CUSTOMS_HOLD"]) {
    const res = triageException({
      kind,
      severity: "HIGH",
      primarySector: "GLOBAL_FORWARDER_MARITIME",
    });
    assert.equal(res.autonomyDecision, "ESCALATE_HUMAN", `Expected ${kind} to escalate`);
    assert.equal(res.requiresHumanApproval, true);
  }
});

test("Exception Resolution: attaches statutory cargo liability cap (COGSA / MONTREAL_MC99) on CARGO_DAMAGE", () => {
  const seaClaim = triageException({
    kind: "CARGO_DAMAGE",
    severity: "HIGH",
    mode: "SEA",
    packages: 4,
    weightKg: 2000,
    claimedUsd: 12_000,
  });
  assert.equal(seaClaim.autonomyDecision, "ESCALATE_HUMAN");
  assert.equal(seaClaim.liabilityEstimate?.regime, "COGSA");
  assert.equal(seaClaim.liabilityEstimate?.statutoryCapUsd, 2000); // 4 * $500

  const airClaim = triageException({
    kind: "CARGO_LOSS",
    severity: "HIGH",
    mode: "AIR",
    weightKg: 100,
    claimedUsd: 8_000,
  });
  assert.equal(airClaim.liabilityEstimate?.regime, "MONTREAL_MC99");
});

test("Exception Resolution: escalates MEDIUM DEADLINE_RISK when recovery cost exceeds workspace auto-spend cap", () => {
  const res = triageException({
    kind: "DEADLINE_RISK",
    severity: "MEDIUM",
    primarySector: "FREIGHT_BROKERAGE_3PL",
    estimatedRecoveryCostMinor: 850_000,
    maxAutoSpendMinor: 500_000,
  });

  assert.equal(res.autonomyDecision, "ESCALATE_HUMAN");
  assert.equal(res.requiresHumanApproval, true);
  assert.ok(res.escalationReason?.includes("exceeds workspace autonomous spend cap"));
});
