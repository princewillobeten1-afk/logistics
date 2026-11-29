import assert from "node:assert/strict";
import test from "node:test";
import { resetLocalStoreForTests } from "./db";
import {
  buildPlatformHelpSystemInstruction,
  createPlatformSupportTicket,
  detectExplicitHumanRequest,
  ensureEscalationReplyPhrase,
  generatePlatformTicketRef,
  listUserPlatformTickets,
  sanitizeInternalRoute,
} from "./platform-help";

test("sanitizeInternalRoute allowlists internal routes and blocks unsafe paths", () => {
  assert.equal(sanitizeInternalRoute("/support"), "/support");
  assert.equal(sanitizeInternalRoute("/settings"), "/settings");
  assert.equal(sanitizeInternalRoute("https://evil.example"), null);
  assert.equal(sanitizeInternalRoute("//evil.example"), null);
  assert.equal(sanitizeInternalRoute("javascript:alert(1)"), null);
});

test("detectExplicitHumanRequest flags human agent, billing, account, and bug requests", () => {
  assert.deepEqual(detectExplicitHumanRequest("I need to speak with a human agent"), {
    escalate: true,
    category: "GENERAL",
  });
  assert.deepEqual(detectExplicitHumanRequest("Can I get a billing invoice refund?"), {
    escalate: true,
    category: "BILLING",
  });
  assert.deepEqual(detectExplicitHumanRequest("My team is locked out of SSO"), {
    escalate: true,
    category: "ACCOUNT",
  });
  assert.deepEqual(detectExplicitHumanRequest("How do I configure WhatsApp for customers?"), {
    escalate: false,
    category: "GENERAL",
  });
});

test("ensureEscalationReplyPhrase only announces human escalation when needed", () => {
  assert.equal(
    ensureEscalationReplyPhrase("Open Customer Support Hub to configure your widget.", false),
    "Open Customer Support Hub to configure your widget.",
  );
  const alreadyEscalated =
    "I'm escalating this to a human agent now so our team can review your invoice.";
  assert.equal(
    ensureEscalationReplyPhrase(alreadyEscalated, true),
    alreadyEscalated,
  );
  const augmented = ensureEscalationReplyPhrase("That billing adjustment requires manual review.", true);
  assert.match(augmented, /escalating this to a human agent now/i);
});

test("buildPlatformHelpSystemInstruction cleanly separates LogisOps Help from Customer Support Hub", () => {
  const prompt = buildPlatformHelpSystemInstruction({
    pathname: "/support",
    authenticated: true,
    orgName: "Meridian Logistics",
    userRole: "ADMIN",
  });
  assert.ok(prompt.includes("LOGISOPS HELP"));
  assert.ok(prompt.includes("CUSTOMER SUPPORT HUB (/support)"));
  assert.ok(prompt.includes("Meridian Logistics"));
});

test("createPlatformSupportTicket persists escalation ticket and lists it for the user", async () => {
  resetLocalStoreForTests();
  const ref = generatePlatformTicketRef();
  assert.match(ref, /^LOPS-[0-9A-F]{6}$/);

  const created = await createPlatformSupportTicket({
    contactName: "Ada Okafor",
    contactEmail: "ada@meridian.example",
    category: "INTEGRATION",
    priority: "URGENT",
    summary: "Need assistance bridging SAP S/4HANA webhook payload.",
    pagePath: "/integrations",
    transcript: [
      { role: "user", text: "Can a human integration engineer check our SAP webhook?" },
      { role: "agent", text: "I can hand this directly to our integration support team." },
    ],
    user: {
      id: "user-111",
      orgId: "org-111",
      orgName: "Meridian Logistics",
      name: "Ada Okafor",
      email: "ada@meridian.example",
      role: "ADMIN",
    },
  });

  assert.match(created.ticketRef, /^LOPS-[0-9A-F]{6}$/);
  assert.equal(created.category, "INTEGRATION");
  assert.equal(created.priority, "URGENT");
  assert.equal(created.status, "OPEN");

  const list = await listUserPlatformTickets("user-111", "org-111", 5);
  assert.equal(list.length, 1);
  assert.equal(list[0]?.ticketRef, created.ticketRef);
  assert.equal(list[0]?.contactEmail, "ada@meridian.example");
});
