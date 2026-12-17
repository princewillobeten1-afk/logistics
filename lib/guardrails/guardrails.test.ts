import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canReleasePayablePayout, evaluateThreeWayMatch } from "./fap-match";
import { classifyCutoffUrgency } from "./cutoffs";
import { evaluateCarrierRisk, haversineKm } from "./fraud";
import { optimizePickPath, type PickStop } from "./wms-picking";
import { computeBackhaulOpportunities, type BackhaulCandidate } from "./backhaul";

describe("Execution Discipline Guardrails", () => {
  it("enforces true 3-way FAP match & payout blocks", () => {
    const dup = evaluateThreeWayMatch({ billedMinor: 10000, expectedMinor: 10000, hasPod: true, hasBol: true, isDuplicate: true });
    assert.equal(dup.matchStatus, "DUPLICATE");

    const noPod = evaluateThreeWayMatch({ billedMinor: 10000, expectedMinor: 10000, hasPod: false, hasBol: true, isDuplicate: false });
    assert.equal(noPod.matchStatus, "MISSING_POD");
    assert.equal(canReleasePayablePayout({ direction: "PAYABLE", matchStatus: noPod.matchStatus }).allowed, false);

    const variance = evaluateThreeWayMatch({ billedMinor: 12000, expectedMinor: 10000, hasPod: true, hasBol: true, isDuplicate: false });
    assert.equal(variance.matchStatus, "VARIANCE");

    const ok = evaluateThreeWayMatch({ billedMinor: 10200, expectedMinor: 10000, hasPod: true, hasBol: true, isDuplicate: false });
    assert.equal(ok.matchStatus, "MATCHED");
    assert.equal(canReleasePayablePayout({ direction: "PAYABLE", matchStatus: "MATCHED" }).allowed, true);

    // Bank-change lock blocks even a matched bill unless overridden
    const future = new Date(Date.now() + 3600_000).toISOString();
    assert.equal(canReleasePayablePayout({ direction: "PAYABLE", matchStatus: "MATCHED", carrierBankLockedUntil: future }).allowed, false);
    assert.equal(canReleasePayablePayout({ direction: "PAYABLE", matchStatus: "MATCHED", carrierBankLockedUntil: future, hasOverride: true }).allowed, true);
  });

  it("classifies 4-hour port cutoff urgency bands", () => {
    const now = Date.now();
    assert.equal(classifyCutoffUrgency(new Date(now - 1000).toISOString(), null, now).urgency, "BREACHED");
    assert.equal(classifyCutoffUrgency(new Date(now + 2 * 3600_000).toISOString(), null, now).urgency, "CRITICAL_4H");
    assert.equal(classifyCutoffUrgency(new Date(now + 8 * 3600_000).toISOString(), null, now).urgency, "WARN_12H");
    assert.equal(classifyCutoffUrgency(new Date(now + 24 * 3600_000).toISOString(), null, now).urgency, "ON_TRACK");
    assert.equal(classifyCutoffUrgency(new Date(now - 1000).toISOString(), new Date(now).toISOString(), now).urgency, "COMPLETED");
  });

  it("flags anti-double-brokering carrier risks (COI, domain spoof, bank lock, broker authority)", () => {
    const risky = evaluateCarrierRisk({
      authorityType: "BROKER",
      authorityStatus: "VERIFIED",
      coiExpiresAt: new Date(Date.now() - 86400_000).toISOString(),
      verifiedEmailDomain: "realcarrier.com",
      contactEmail: "dispatch@gmail.com",
      bankChangeLockedUntil: new Date(Date.now() + 3600_000).toISOString(),
    });
    assert.equal(risky.blocked, true);
    assert.ok(risky.riskScore >= 80);
    assert.ok(risky.flags.some((f) => f.code === "COI_EXPIRED"));
    assert.ok(risky.flags.some((f) => f.code === "EMAIL_DOMAIN_MISMATCH"));
    assert.ok(risky.flags.some((f) => f.code === "BANK_CHANGE_LOCK"));

    const clean = evaluateCarrierRisk({
      authorityType: "MOTOR_CARRIER",
      authorityStatus: "VERIFIED",
      coiExpiresAt: new Date(Date.now() + 90 * 86400_000).toISOString(),
      verifiedEmailDomain: "realcarrier.com",
      contactEmail: "ops@realcarrier.com",
      bankChangeLockedUntil: null,
    });
    assert.equal(clean.blocked, false);
    assert.equal(clean.riskScore, 0);
    assert.ok(haversineKm(6.5244, 3.3792, 6.5244, 3.3792) === 0);
  });

  it("reduces warehouse walking distance with serpentine S-shape pick path", () => {
    const messy: PickStop[] = [
      { binCode: "A-04-06-L1", zone: "A", aisle: 4, rack: 6, level: 1, sku: "S1", qty: 1 },
      { binCode: "A-01-06-L1", zone: "A", aisle: 1, rack: 6, level: 1, sku: "S2", qty: 1 },
      { binCode: "B-06-06-L1", zone: "B", aisle: 6, rack: 6, level: 1, sku: "S3", qty: 1 },
      { binCode: "A-01-10-L1", zone: "A", aisle: 1, rack: 10, level: 1, sku: "S4", qty: 1 },
      { binCode: "B-01-06-L1", zone: "B", aisle: 1, rack: 6, level: 1, sku: "S5", qty: 1 },
      { binCode: "A-02-09-L1", zone: "A", aisle: 2, rack: 9, level: 1, sku: "S6", qty: 1 },
      { binCode: "A-02-02-L1", zone: "A", aisle: 2, rack: 2, level: 1, sku: "S7", qty: 1 },
    ];
    const res = optimizePickPath(messy);
    assert.ok(res.optimizedWalkM < res.naiveWalkM, `expected ${res.optimizedWalkM} < ${res.naiveWalkM}`);
    assert.ok(res.savedPct >= 15, `expected >=15% savings, got ${res.savedPct}%`);
    // Aisle 1 ascending, aisle 2 descending (S-shape)
    assert.deepEqual(
      res.ordered.slice(0, 4).map((s) => s.binCode),
      ["A-01-06-L1", "A-01-10-L1", "A-02-09-L1", "A-02-02-L1"],
    );
  });

  it("matches inbound arrivals with outbound reloads to minimize empty miles", () => {
    const inbound: BackhaulCandidate[] = [
      { id: "in1", reference: "LG-1", state: "IN_TRANSIT", originCity: "Calabar", originLat: 4.9757, originLng: 8.3417, destCity: "Lagos", destLat: 6.5244, destLng: 3.3792, distanceKm: 520 },
    ];
    const outbound: BackhaulCandidate[] = [
      { id: "out1", reference: "LG-2", state: "PLANNED", originCity: "Ikeja", originLat: 6.6018, originLng: 3.3515, destCity: "Calabar", destLat: 4.9757, destLng: 8.3417, distanceKm: 520 },
      { id: "out2", reference: "LG-3", state: "PLANNED", originCity: "Kano", originLat: 12.0022, originLng: 8.5920, destCity: "Lagos", destLat: 6.5244, destLng: 3.3792, distanceKm: 1000 },
    ];
    const matches = computeBackhaulOpportunities(inbound, outbound, 100);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].outboundRef, "LG-2");
    assert.ok(matches[0].deadheadKm < 15);
    assert.ok(matches[0].savedEmptyKm > 500);
  });
});
