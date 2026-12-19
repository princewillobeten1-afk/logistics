import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { evaluateSoftLimit, PLAN_CATALOG, TRIAL_LIMITS } from "./billing/plans";
import { verifyPaystackSignature, verifyStripeSignature } from "./billing/providers";
import { mapFmcsaPayload } from "./external/fmcsa";
import { generateEdiX12, parseEdiX12, type EdiTransactionSet } from "./external/edi-x12";
import { getStorageBackendStatus } from "./documents/storage";

describe("Tier-1 Enterprise Scale & External Adapters", () => {
  it("reports storage backend status cleanly", () => {
    const status = getStorageBackendStatus();
    assert.ok(["s3", "supabase", "local"].includes(status.backend));
    assert.equal(status.persistent, status.backend !== "local");
  });

  it("evaluates 14-day trial & soft-limit thresholds", () => {
    const future = new Date(Date.now() + 7 * 86400_000).toISOString();
    const past = new Date(Date.now() - 86400_000).toISOString();

    assert.equal(evaluateSoftLimit({ used: 100, limit: 250, status: "TRIALING", trialEndsAt: future }).state, "OK");
    assert.equal(evaluateSoftLimit({ used: 210, limit: 250, status: "ACTIVE" }).state, "SOFT_WARN_80");
    assert.equal(evaluateSoftLimit({ used: 260, limit: 250, status: "ACTIVE" }).state, "SOFT_EXCEEDED");
    assert.equal(evaluateSoftLimit({ used: 10, limit: 250, status: "TRIALING", trialEndsAt: past }).state, "HARD_LOCKED");
    assert.equal(TRIAL_LIMITS.aiRunLimit, 200);
    assert.equal(PLAN_CATALOG.ENTERPRISE.priceUsdMonthly, 1499);
    assert.equal(PLAN_CATALOG.ENTERPRISE.aiRunLimit, 25000);
  });

  it("verifies Paystack HMAC-SHA512 & Stripe HMAC-SHA256 webhook signatures", () => {
    const body = JSON.stringify({ event: "charge.success" });
    const secret = "whsec_test_123";
    const psSig = createHmac("sha512", secret).update(body).digest("hex");
    assert.equal(verifyPaystackSignature(body, psSig, secret), true);
    assert.equal(verifyPaystackSignature(body, "bad", secret), false);

    const ts = String(Math.floor(Date.now() / 1000));
    const stSig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
    assert.equal(verifyStripeSignature(body, `t=${ts},v1=${stSig}`, secret), true);
    assert.equal(verifyStripeSignature(body, `t=${ts},v1=deadbeef`, secret), false);
  });

  it("maps FMCSA carrier payload to authority & risk fields", () => {
    const ok = mapFmcsaPayload("123456", { legalName: "Acme Freight", allowedToOperate: "Y", commonAuthorityStatus: "A", brokerAuthorityStatus: "N", bipdInsuranceOnFile: 1000 }, "LIVE");
    assert.equal(ok.authorityType, "MOTOR_CARRIER");
    assert.equal(ok.authorityStatus, "VERIFIED");
    assert.equal(ok.bipdInsuranceOnFileUsd, 1_000_000);

    const revoked = mapFmcsaPayload("999999", { legalName: "Shady Broker", allowedToOperate: "N", commonAuthorityStatus: "N", brokerAuthorityStatus: "A" }, "SANDBOX");
    assert.equal(revoked.authorityType, "BROKER");
    assert.equal(revoked.authorityStatus, "REVOKED");
  });

  it("round-trips ASC X12 EDI 204, 214, 210, 856, 940, and 945", () => {
    const sets: EdiTransactionSet[] = ["204", "214", "210", "856", "940", "945"];
    for (const ts of sets) {
      const { rawX12, controlNumber } = generateEdiX12({
        transactionSet: ts,
        shipmentRef: "LG-77777",
        weightKg: 250,
        amountMinor: 150_000,
        statusCode: "D1",
      });
      const parsed = parseEdiX12(rawX12);
      assert.equal(parsed.transactionSet, ts);
      assert.equal(parsed.controlNumber, controlNumber);
      assert.equal(parsed.shipmentRef, "LG-77777");
      if (ts === "214") assert.equal(parsed.statusCode, "D1");
      if (ts === "210") assert.equal(parsed.amountMinor, 150_000);
      if (ts === "856") assert.ok(parsed.sscc && parsed.sscc.length >= 18);
    }
  });
});
