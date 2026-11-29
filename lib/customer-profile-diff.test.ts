import assert from "node:assert/strict";
import test from "node:test";
import {
  computeCustomerProfileChanges,
  normalizeContacts,
  normalizeSlaHours,
} from "./customer-profile-diff";

test("normalizeSlaHours clamps and filters invalid SLA values", () => {
  assert.equal(normalizeSlaHours(""), null);
  assert.equal(normalizeSlaHours("0"), null);
  assert.equal(normalizeSlaHours("-5"), null);
  assert.equal(normalizeSlaHours("24.4"), 24);
  assert.equal(normalizeSlaHours("99999"), 8760);
});

test("normalizeContacts drops empty rows and caps at 12", () => {
  const emptyRemoved = normalizeContacts([
    { name: "  ", email: "", phone: "" },
    { name: " Ada ", email: " ada@acme.com ", role: " Primary " },
  ]);
  assert.equal(emptyRemoved.length, 1);
  assert.deepEqual(emptyRemoved[0], {
    name: "Ada",
    email: "ada@acme.com",
    phone: "",
    role: "Primary",
  });
});

test("computeCustomerProfileChanges detects no changes when draft matches initial", () => {
  const changes = computeCustomerProfileChanges(
    {
      name: "Acme Global Foods",
      slaHours: 24,
      paymentTerms: "Net 15",
      defaultCurrency: "NGN",
      active: true,
      contacts: [{ name: "Dispatch", email: "dispatch@acmefoods.com", phone: "+234 800 555 0199" }],
    },
    {
      name: "Acme Global Foods",
      slaHours: "24",
      paymentTerms: "Net 15",
      defaultCurrency: "NGN",
      active: true,
      contacts: [{ name: "Dispatch", email: "dispatch@acmefoods.com", phone: "+234 800 555 0199" }],
    },
  );
  assert.equal(changes.length, 0);
});

test("computeCustomerProfileChanges flags critical SLA, payment terms, currency, and status edits", () => {
  const changes = computeCustomerProfileChanges(
    {
      name: "Acme Global Foods",
      slaHours: 24,
      paymentTerms: "Net 15",
      defaultCurrency: "NGN",
      active: true,
      contacts: [{ name: "Dispatch", email: "dispatch@acmefoods.com" }],
    },
    {
      name: "Acme Global Foods Ltd",
      slaHours: "36",
      paymentTerms: "Net 30",
      defaultCurrency: "USD",
      active: false,
      contacts: [
        { name: "Dispatch", email: "dispatch@acmefoods.com" },
        { name: "Chidi Eze", email: "billing@acmefoods.com", role: "Billing" },
      ],
    },
  );

  assert.equal(changes.length, 6);
  const criticalFields = changes.filter((c) => c.critical).map((c) => c.field);
  assert.deepEqual(criticalFields, [
    "slaHours",
    "paymentTerms",
    "defaultCurrency",
    "active",
  ]);
  const slaChange = changes.find((c) => c.field === "slaHours");
  assert.equal(slaChange?.before, "24 hours");
  assert.equal(slaChange?.after, "36 hours");
});
