import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRoleScopedVoiceSystemInstruction,
  buildTwimlGatherResponse,
  computeTwilioSignature,
  decideVoiceCallApproval,
  dispatchOutboundVoiceCall,
  escapeXml,
  evaluateOutboundCallPolicy,
  extractHeuristicOutcome,
  finalizeVoiceCallOutcome,
  listVoiceAutomationRules,
  listVoiceCalls,
  scanOperationsAndTriggerCalls,
  updateVoiceAutomationRule,
  validateE164Phone,
  verifyTwilioSignature,
} from "./voice-agent";
import { resetLocalStoreForTests } from "./db";

test("validateE164Phone normalizes valid E.164 numbers and rejects malformed ones", () => {
  assert.deepEqual(validateE164Phone(""), { valid: true, normalized: null });
  assert.deepEqual(validateE164Phone("+1 (415) 555-2671"), {
    valid: true,
    normalized: "+14155552671",
  });
  assert.equal(validateE164Phone("08012345678").valid, false);
  assert.equal(validateE164Phone("+0123456").valid, false);
  assert.equal(validateE164Phone("not-a-phone").valid, false);
});

test("evaluateOutboundCallPolicy auto-calls routine confirmations and gates high-stakes calls", () => {
  const routineWarehouse = evaluateOutboundCallPolicy({
    direction: "OUTBOUND",
    partyRole: "WAREHOUSE",
    objective: "Confirm receiving dock bay and unloading slot for shipment SHP-1001.",
  });
  assert.equal(routineWarehouse.requiresApproval, false);
  assert.equal(routineWarehouse.policyGate, "AUTO_APPROVED");

  const routineSupplier = evaluateOutboundCallPolicy({
    direction: "OUTBOUND",
    partyRole: "SUPPLIER",
    objective: "Verify cargo is packed and staged for carrier pickup at 14:00.",
  });
  assert.equal(routineSupplier.requiresApproval, false);

  const highStakesRefund = evaluateOutboundCallPolicy({
    direction: "OUTBOUND",
    partyRole: "CUSTOMER",
    objective: "Discuss cargo damage claim and partial refund settlement.",
  });
  assert.equal(highStakesRefund.requiresApproval, true);
  assert.equal(highStakesRefund.policyGate, "PENDING_APPROVAL");

  const ruleGated = evaluateOutboundCallPolicy({
    direction: "OUTBOUND",
    partyRole: "WAREHOUSE",
    objective: "Confirm dock bay.",
    ruleAutonomyMode: "REQUIRE_APPROVAL",
  });
  assert.equal(ruleGated.requiresApproval, true);

  const inbound = evaluateOutboundCallPolicy({
    direction: "INBOUND",
    partyRole: "CUSTOMER",
    objective: "Customer calling to request a refund.",
  });
  assert.equal(inbound.requiresApproval, false);
});

test("Twilio HMAC-SHA1 signature verification validates authentic requests and rejects tampered ones", () => {
  const token = "test_twilio_auth_secret_12345678";
  const url = "https://example.com/api/webhooks/twilio/voice?workspace=abc";
  const params = {
    CallSid: "CA1234567890",
    From: "+14155550101",
    SpeechResult: "Dock 4 is open at 3 PM",
  };
  const sig = computeTwilioSignature(token, url, params);
  assert.equal(verifyTwilioSignature(token, url, params, sig), true);
  assert.equal(
    verifyTwilioSignature(token, url, { ...params, SpeechResult: "Tampered" }, sig),
    false,
  );
  assert.equal(verifyTwilioSignature(token, url, params, "bad-sig"), false);
});

test("buildTwimlGatherResponse safely escapes XML special characters", () => {
  assert.equal(escapeXml(`Dock <4> & "Bay A"`), "Dock &lt;4&gt; &amp; &quot;Bay A&quot;");
  const xml = buildTwimlGatherResponse({
    sayText: `Confirming <SHP-1> & ETA`,
    actionUrl: `https://example.com/hook?a=1&b=2`,
  });
  assert.ok(xml.includes("&lt;SHP-1&gt; &amp; ETA"));
  assert.ok(xml.includes("action=\"https://example.com/hook?a=1&amp;b=2\""));
  assert.ok(xml.includes("<Gather input=\"speech\""));
});

test("buildRoleScopedVoiceSystemInstruction enforces strict customer privacy boundaries", () => {
  const customerPrompt = buildRoleScopedVoiceSystemInstruction({
    orgName: "Acme Freight",
    direction: "OUTBOUND",
    partyRole: "CUSTOMER",
    counterpartyName: "Global Retail",
    objective: "Share revised ETA for SHP-900",
    shipmentContext: "Reference SHP-900, status IN_TRANSIT, Lagos to Abuja.",
  });
  assert.ok(customerPrompt.includes("STRICT PRIVACY BOUNDARY"));
  assert.ok(customerPrompt.includes("NEVER disclose internal carrier buy rates"));

  const warehousePrompt = buildRoleScopedVoiceSystemInstruction({
    orgName: "Acme Freight",
    direction: "OUTBOUND",
    partyRole: "WAREHOUSE",
    counterpartyName: "North Hub",
    objective: "Confirm dock slot",
  });
  assert.ok(warehousePrompt.includes("exact dock bay number"));
});

test("extractHeuristicOutcome captures dock bay, ETA, discrepancies, and follow-up agents", () => {
  const outcome = extractHeuristicOutcome(
    {
      partyRole: "WAREHOUSE",
      counterpartyName: "Lagos Hub",
      objective: "Confirm receiving dock",
      shipmentReference: "SHP-204",
    },
    [
      {
        speaker: "agent",
        text: "Calling to confirm receiving bay for SHP-204.",
        at: new Date().toISOString(),
      },
      {
        speaker: "counterparty",
        text: "Confirmed, pull into Dock B4, arrival window at 14:30. Forklift is ready.",
        at: new Date().toISOString(),
      },
    ],
  );
  assert.equal(outcome.confirmedDockBay, "B4");
  assert.equal(outcome.confirmedStatus, "CONFIRMED");
  assert.equal(outcome.discrepancyFlag, false);
  assert.ok(outcome.recommendedFollowUpAgents.includes("warehouse-coordination"));

  const escalated = extractHeuristicOutcome(
    {
      partyRole: "CUSTOMER",
      counterpartyName: "RetailCo",
      objective: "Delivery check",
      shipmentReference: "SHP-205",
    },
    [
      {
        speaker: "counterparty",
        text: "Two pallets arrived damaged, I need a refund and want a manager.",
        at: new Date().toISOString(),
      },
    ],
  );
  assert.equal(escalated.discrepancyFlag, true);
  assert.equal(escalated.escalationNeeded, true);
  assert.ok(escalated.recommendedFollowUpAgents.includes("exception-resolution"));
  assert.ok(escalated.recommendedFollowUpAgents.includes("human-escalation"));
});

test("tenant-scoped voice calls, approval gating, rules, and post-call finalization persist end-to-end", async () => {
  resetLocalStoreForTests();
  const orgId = "11111111-1111-4111-8111-111111111111";

  // 1. Default automation rules auto-seed and update cleanly
  const rules = await listVoiceAutomationRules(orgId);
  assert.equal(rules.length, 5);
  const updatedRule = await updateVoiceAutomationRule(orgId, "supplier_pickup_readiness", {
    autonomyMode: "REQUIRE_APPROVAL",
    enabled: false,
  });
  assert.equal(updatedRule?.autonomyMode, "REQUIRE_APPROVAL");
  assert.equal(updatedRule?.enabled, false);

  // 2. Routine outbound call auto-approves
  const routine = await dispatchOutboundVoiceCall(orgId, {
    direction: "OUTBOUND",
    partyRole: "WAREHOUSE",
    counterpartyName: "Apapa Receiving Hub",
    objective: "Confirm receiving dock slot for inbound pallets.",
    createdBy: "ops@acme.test",
  });
  assert.equal(routine.ok, true);
  if (routine.ok) {
    assert.equal(routine.call.policyGate, "AUTO_APPROVED");
    assert.equal(routine.call.status, "QUEUED");

    // Finalize routine call & verify follow-up agents and updates applied
    const done = await finalizeVoiceCallOutcome(orgId, routine.call.id, {
      durationSec: 42,
      actor: "ops@acme.test",
      transcript: [
        {
          speaker: "counterparty",
          text: "Dock 7 is reserved for arrival at 3pm.",
          at: new Date().toISOString(),
        },
      ],
    });
    assert.equal(done.ok, true);
    if (done.ok) {
      assert.equal(done.call.status, "COMPLETED");
      assert.equal(done.outcome.confirmedDockBay, "7");
      assert.ok(done.call.followUpAgents.includes("warehouse-coordination"));
      assert.ok(done.call.appliedUpdates.length >= 1);

      // Duplicate status callback / replay must be idempotent and not duplicate appliedUpdates
      const replay = await finalizeVoiceCallOutcome(orgId, routine.call.id, {
        durationSec: 99,
        actor: "twilio-status-webhook",
        transcript: [
          {
            speaker: "counterparty",
            text: "Dock 99 conflict replay",
            at: new Date().toISOString(),
          },
        ],
      });
      assert.equal(replay.ok, true);
      if (replay.ok) {
        assert.equal(replay.call.durationSec, 42);
        assert.equal(replay.outcome.confirmedDockBay, "7");
        assert.equal(replay.call.appliedUpdates.length, done.call.appliedUpdates.length);
      }
    }
  }

  // 3. High-stakes outbound call pauses in AWAITING_APPROVAL and can be approved
  const gated = await dispatchOutboundVoiceCall(orgId, {
    direction: "OUTBOUND",
    partyRole: "CUSTOMER",
    counterpartyName: "Apex Retail",
    objective: "Discuss urgent cancellation and damage claim refund.",
    createdBy: "ops@acme.test",
  });
  assert.equal(gated.ok, true);
  if (gated.ok) {
    assert.equal(gated.call.status, "AWAITING_APPROVAL");
    assert.equal(gated.call.policyGate, "PENDING_APPROVAL");

    const approved = await decideVoiceCallApproval(
      orgId,
      gated.call.id,
      "APPROVED",
      "approver@acme.test",
    );
    assert.equal(approved.ok, true);
    if (approved.ok) {
      assert.equal(approved.call.policyGate, "APPROVED");
      assert.equal(approved.call.status, "QUEUED");
    }
  }

  // 4. Tenant isolation check: another org sees zero calls from orgId
  const otherOrgId = "22222222-2222-4222-8222-222222222222";
  const otherCalls = await listVoiceCalls(otherOrgId);
  assert.equal(otherCalls.length, 0);

  // 5. Operations scan runs cleanly even on empty workspace
  const scan = await scanOperationsAndTriggerCalls(otherOrgId, "ops@other.test");
  assert.equal(scan.scannedShipments, 0);
  assert.equal(scan.triggeredCalls.length, 0);
});


test("Voice Agent: TwiML silence fallback uses connected business orgName and redacts customer-role secrets", () => {
  const twiml = buildTwimlGatherResponse({
    sayText:
      "Hello! Your shipment LG-551 is on schedule. Pickup OTP: 774201, buy_rate: $1,800, /driver/tok_secret_99.",
    actionUrl: "https://example.com/api/webhooks/twilio/voice",
    orgName: "Midwest FTL Freight",
    partyRole: "CUSTOMER",
  });

  assert.ok(twiml.includes("Midwest FTL Freight dispatch"));
  assert.equal(twiml.includes("LogisOps dispatch"), false);
  assert.equal(twiml.includes("774201"), false);
  assert.equal(twiml.includes("tok_secret_99"), false);
  assert.equal(twiml.includes("buy_rate"), false);
  assert.ok(twiml.includes("LG-551"));
});
