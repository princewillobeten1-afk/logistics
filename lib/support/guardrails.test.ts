import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPrivacySafeTrackingPrompt,
  buildTenantBrandedGreeting,
  checkSupportBookingScope,
  sanitizeSupportOutboundReply,
} from "./guardrails";

test("AI Customer Support: redacts Pickup OTPs, driver magic links, buy rates, and internal agent jargon", () => {
  const dirty =
    "The Orchestrator Agent booked your shipment! Pickup OTP: 839214. Track via https://logisops.onrender.com/driver/secret_tok_999. Carrier buy_rate: $1,200 gross_margin: 18%.";
  const clean = sanitizeSupportOutboundReply(dirty, "Northstar Freight");

  assert.equal(clean.includes("839214"), false);
  assert.equal(clean.includes("secret_tok_999"), false);
  assert.equal(clean.includes("buy_rate"), false);
  assert.equal(clean.includes("Orchestrator Agent"), false);
  assert.ok(clean.includes("Northstar Freight"));
});

test("AI Customer Support: greeting uses connected business name instead of generic platform label", () => {
  const greet = buildTenantBrandedGreeting({
    companyName: "Midwest FTL Freight",
    customerName: "Sarah",
  });
  assert.ok(greet.includes("Welcome to Midwest FTL Freight Support"));
  assert.ok(greet.includes("Hello Sarah!"));
  assert.equal(greet.includes("Welcome to Logistics Support"), false);
});

test("AI Customer Support: privacy-safe tracking prompt never leaks other customers' shipments", () => {
  const prompt = buildPrivacySafeTrackingPrompt("NaijaSwift Courier");
  assert.ok(prompt.includes("NaijaSwift Courier"));
  assert.equal(prompt.includes("Recent active shipments"), false);
});

test("AI Customer Support: pre-booking scope check politely flags out-of-scope corridors", () => {
  const out = checkSupportBookingScope({
    originCity: "Lagos",
    destinationCity: "London",
    preferredMode: "ROAD",
    weightKg: 50,
    businessContext: {
      companyName: "NaijaSwift Courier",
      primarySector: "REGIONAL_LAST_MILE",
      allowedModes: ["ROAD"],
      defaultCurrency: "NGN",
      defaultSlaHours: 24,
    },
  });
  assert.equal(out.inScope, false);
  assert.ok(out.customerNotice?.includes("NaijaSwift Courier"));
  assert.ok(out.customerNotice?.includes("ROAD"));

  const ok = checkSupportBookingScope({
    originCity: "Lagos",
    destinationCity: "Abuja",
    preferredMode: "ROAD",
    weightKg: 50,
    businessContext: {
      companyName: "NaijaSwift Courier",
      primarySector: "REGIONAL_LAST_MILE",
      allowedModes: ["ROAD"],
      defaultCurrency: "NGN",
      defaultSlaHours: 24,
    },
  });
  assert.equal(ok.inScope, true);
  assert.equal(ok.customerNotice, null);
});
