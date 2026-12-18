import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { calculateMultiModeDim, calculateNmfc13TierClass } from "../catalog/rating";
import { checkFmcDdBillingRule, computeFscTotalMinor } from "../finance/accessorials";
import { estimateCargoLiabilityCap } from "../claims/liability";
import { checkIncotermWarnings, isCogsaSinglePackageRisk } from "./incoterms";

describe("Industry-Standard Quick Wins", () => {
  it("calculates multi-mode DIM weight (rounding inches up for parcel 139)", () => {
    const parcel = calculateMultiModeDim({ mode: "PARCEL_IN_139", length: 18, width: 14, height: 10, actualWeight: 6 });
    assert.equal(parcel.dimWeight, 19); // 2520 / 139 = 18.13 -> 19 lb
    assert.equal(parcel.chargeableWeight, 19);

    const frac = calculateMultiModeDim({ mode: "PARCEL_IN_139", length: 17.2, width: 13.1, height: 9.5, actualWeight: 5 });
    assert.equal(frac.dimWeight, 19); // ceil to 18x14x10

    const air = calculateMultiModeDim({ mode: "AIR_CM_6000", length: 100, width: 100, height: 100, actualWeight: 120 });
    assert.equal(air.dimWeight, 166.67);
    assert.equal(air.chargeableWeight, 166.67);
  });

  it("assigns 2025-2026 NMFC 13-tier LTL density class", () => {
    const res = calculateNmfc13TierClass({ lengthIn: 48, widthIn: 40, heightIn: 36, totalWeightLb: 330 });
    assert.ok(res);
    assert.equal(res.volumeCuFt, 40);
    assert.equal(res.densityLbPerCuFt, 8.25);
    assert.equal(res.freightClass, 100); // Class 100 under 13-tier (was 110)

    const dense = calculateNmfc13TierClass({ lengthIn: 48, widthIn: 40, heightIn: 24, totalWeightLb: 2000 });
    assert.equal(dense?.freightClass, 50);
  });

  it("computes FSC formula and flags FMC >30-day D&D invoices", () => {
    const fsc = computeFscTotalMinor({ miles: 1000, currentDieselPerGal: 4.5, basePegPerGal: 1.25, assumedMpg: 6 });
    assert.equal(fsc.perMile, 0.5417);
    assert.equal(fsc.totalUsd, 541.7);

    const late = checkFmcDdBillingRule({ lastChargeDateIso: "2026-01-01", invoiceIssuedIso: "2026-02-05" });
    assert.equal(late.compliant, false);
    assert.equal(late.daysElapsed, 35);

    const ok = checkFmcDdBillingRule({ lastChargeDateIso: "2026-01-01", invoiceIssuedIso: "2026-01-20" });
    assert.equal(ok.compliant, true);
  });

  it("estimates statutory cargo liability caps accurately", () => {
    const cogsa = estimateCargoLiabilityCap({ regime: "COGSA", packages: 1, claimedUsd: 80000 });
    assert.equal(cogsa.statutoryCapUsd, 500);
    assert.equal(cogsa.shortfallUsd, 79500);

    const mc99 = estimateCargoLiabilityCap({ regime: "MONTREAL_MC99", weightKg: 100, claimedUsd: 5000 });
    assert.equal(mc99.statutoryCapUsd, 3517.8); // 100 * 26 * 1.353
    assert.equal(mc99.unbreakable, true);
  });

  it("flags Incoterms 2020 mistakes and COGSA single-package BOL risk", () => {
    const fob = checkIncotermWarnings({ incoterm: "FOB", mode: "OCEAN" });
    assert.ok(fob.some((w) => w.code === "INCO_FOB_CONTAINER"));

    const cif = checkIncotermWarnings({ incoterm: "CIF", mode: "OCEAN" });
    assert.ok(cif.some((w) => w.code === "INCO_CIF_MIN_INSURANCE"));

    assert.equal(isCogsaSinglePackageRisk({ pieces: 1, cargoText: "1 x 40ft container" }), true);
    assert.equal(isCogsaSinglePackageRisk({ pieces: 100, cargoText: "100 cartons in 40ft container" }), false);
  });
});
