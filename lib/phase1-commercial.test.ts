import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeFapVariance } from "./finance/store";
import { computeChargeableWeightKg, computeVolumetricWeightKg } from "./catalog/store";
import { calculateRateChargeMinor, matchBestCarrierRate, type CarrierRateRecord } from "./rates/store";
import { generateDeliveryOtp, hashOpaqueToken, verifyDeliveryOtp } from "./driver/tokens";

describe("Phase 1 Commercial & Physical Execution", () => {
  it("flags FAP variance when carrier bill exceeds expected quote by >5%", () => {
    const ok = computeFapVariance(10400, 10000);
    assert.equal(ok.varianceMinor, 400);
    assert.equal(ok.flagged, false);

    const flagged = computeFapVariance(11200, 10000);
    assert.equal(flagged.varianceMinor, 1200);
    assert.equal(flagged.variancePct, 12);
    assert.equal(flagged.flagged, true);

    const under = computeFapVariance(9000, 10000);
    assert.equal(under.flagged, false);
  });

  it("computes volumetric and chargeable weight accurately", () => {
    const vol = computeVolumetricWeightKg(50, 40, 30); // 60000 / 5000 = 12 kg
    assert.equal(vol, 12);
    assert.equal(computeChargeableWeightKg(8, vol), 12);
    assert.equal(computeChargeableWeightKg(15, vol), 15);
    assert.equal(computeVolumetricWeightKg(null, 40, 30), null);
  });

  it("matches best contracted carrier rate with minimum charge enforcement", () => {
    const base: CarrierRateRecord = {
      id: "r1",
      carrier_id: "c1",
      carrier_name: "Spot Express",
      mode: "ROAD",
      origin_region: "Lagos",
      destination_region: "Abuja",
      basis: "PER_KG",
      amount_minor: 500,
      currency: "NGN",
      min_charge_minor: 5000,
      transit_hours: 24,
      valid_from: new Date(Date.now() - 86400_000).toISOString(),
      valid_to: null,
      contracted: false,
      created_at: new Date().toISOString(),
    };
    const contract: CarrierRateRecord = {
      ...base,
      id: "r2",
      carrier_id: "c2",
      carrier_name: "Contract Haulage",
      amount_minor: 450,
      contracted: true,
    };

    assert.equal(calculateRateChargeMinor(base, { weightKg: 2 }), 5000); // min charge
    assert.equal(calculateRateChargeMinor(contract, { weightKg: 20 }), 9000);

    const best = matchBestCarrierRate([base, contract], {
      mode: "ROAD",
      origin: "Lagos, NG",
      destination: "Abuja, NG",
      weightKg: 20,
    });
    assert.ok(best);
    assert.equal(best.rate.id, "r2");
    assert.equal(best.estimatedMinor, 9000);
  });

  it("hashes driver tokens deterministically and verifies 6-digit OTPs", () => {
    const h1 = hashOpaqueToken("abc123token");
    const h2 = hashOpaqueToken("abc123token");
    assert.equal(h1, h2);
    assert.notEqual(h1, "abc123token");

    const { otp, hash } = generateDeliveryOtp();
    assert.match(otp, /^\d{6}$/);
    assert.equal(verifyDeliveryOtp(otp, hash), true);
    assert.equal(verifyDeliveryOtp("000000", hash), otp === "000000");
    assert.equal(verifyDeliveryOtp("", hash), false);
  });
});
