import assert from "node:assert/strict";
import test from "node:test";
import { formatCustomerMilestoneMessage } from "./templates";

test("Customer Communication: formats tenant-branded milestone alerts with public tracking link", () => {
  const msg = formatCustomerMilestoneMessage({
    companyName: "Northstar Logistics",
    customerName: "Chidi",
    shipmentReference: "LG-88210",
    orderReference: "PO-2026-044",
    milestone: "BOOKED",
    originCity: "Lagos",
    destinationCity: "Abuja",
    etaText: "Dec 24, 2026 14:00",
    trackingUrl: "https://logisops.onrender.com/track/LG-88210",
  });

  assert.ok(msg.includes("Hi Chidi,"));
  assert.ok(msg.includes("Northstar Logistics"));
  assert.ok(msg.includes("LG-88210"));
  assert.ok(msg.includes("https://logisops.onrender.com/track/LG-88210"));
  assert.ok(msg.includes("— Northstar Logistics"));
});

test("Customer Communication: strips leaked Pickup OTP, driver links, and buy rates from outbound milestone updates", () => {
  const msg = formatCustomerMilestoneMessage({
    companyName: "ArcticLine Cold Chain",
    shipmentReference: "CC-901",
    milestone: "DELAYED",
    originCity: "Chicago",
    destinationCity: "Dallas",
    detail:
      "Orchestrator Agent update: Pickup OTP: 992811, driver link /driver/abc123secret999, buy_rate: $1,950. Revised ETA is 2h later due to weather.",
  });

  assert.equal(msg.includes("992811"), false);
  assert.equal(msg.includes("abc123secret999"), false);
  assert.equal(msg.includes("buy_rate"), false);
  assert.equal(msg.includes("Orchestrator Agent"), false);
  assert.ok(msg.includes("ArcticLine Cold Chain"));
  assert.ok(msg.includes("Revised ETA is 2h later"));
});
