import assert from "node:assert/strict";
import test from "node:test";
import {
  extractBotTokenFromStored,
  sealTelegramCredentials,
  verifyTelegramBotToken,
} from "./telegram";

test("sealTelegramCredentials and extractBotTokenFromStored round-trip bot tokens cleanly", () => {
  const sampleToken = "123456789:AAExampleTelegramBotToken_1234567890";
  const sealed = sealTelegramCredentials(sampleToken);
  assert.notEqual(sealed, sampleToken);

  const extracted = extractBotTokenFromStored(Buffer.from(sealed, "utf8"), {});
  assert.equal(extracted, sampleToken);

  const fromLegacyConfig = extractBotTokenFromStored(null, { bot_token: sampleToken });
  assert.equal(fromLegacyConfig, sampleToken);
});

test("verifyTelegramBotToken rejects malformed tokens locally before making network calls", async () => {
  const bad = await verifyTelegramBotToken("not-a-valid-token");
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.match(bad.error, /Invalid bot token format/i);
  }
});

test("sealTelegramCredentials and configureTelegramChannelInDb succeed in production even when CREDENTIALS_KEY is unset", async () => {
  const { configureTelegramChannelInDb } = await import("./telegram");
  const prevNodeEnv = process.env.NODE_ENV;
  const prevCredKey = process.env.CREDENTIALS_KEY;
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/getMe")) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: 987654321,
            username: "logisops_test_bot",
            first_name: "LogisOps Test Bot",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.CREDENTIALS_KEY;

    const sampleToken = "987654321:AAExampleTelegramBotToken_1234567890";
    const sealed = sealTelegramCredentials(sampleToken);
    assert.ok(sealed.startsWith("fbenc:"));
    assert.equal(
      extractBotTokenFromStored(Buffer.from(sealed, "utf8"), {}),
      sampleToken,
    );

    const res = await configureTelegramChannelInDb({
      orgId: "00000000-0000-0000-0000-000000000001",
      fields: { bot_token: sampleToken },
    });
    assert.equal(res.ok, true);
    assert.equal(res.username, "logisops_test_bot");
  } finally {
    globalThis.fetch = origFetch;
    if (prevNodeEnv === undefined) {
      delete (process.env as Record<string, string | undefined>).NODE_ENV;
    } else {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
    if (prevCredKey === undefined) delete process.env.CREDENTIALS_KEY;
    else process.env.CREDENTIALS_KEY = prevCredKey;
  }
});

test("Telegram Customer Support Agent retains multi-turn conversation memory and hands off completed bookings to Orchestrator Agent", async () => {
  const { processOmnichannelSupportTurn } = await import("@/lib/agents/autonomous");
  const { query, runWithOrgScope } = await import("@/lib/db");

  const testOrgId = "00000000-0000-0000-0000-000000000001";
  const telegramChatId = `tg-mem-test-${Date.now()}`;

  // Turn 1: Customer introduces themselves and specifies cargo + weight, without cities yet
  const turn1 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Princewill Obeten",
    message: "Hi, my name is Princewill. I want to book a shipment of 450kg of medical equipment",
    orgId: testOrgId,
  });
  assert.equal(turn1.ok, true);
  assert.equal(turn1.orderReference, null, "Should not create order before cities are provided");
  assert.equal(Boolean(turn1.autonomous?.draftSaved), true, "Should save partial draft memory on Turn 1");

  // Turn 2: Customer provides only the pickup city
  const turn2 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Princewill Obeten",
    message: "Pickup is in Lagos",
    orgId: testOrgId,
  });
  assert.equal(turn2.ok, true);
  assert.equal(turn2.orderReference, null, "Should wait for destination city on Turn 2");
  assert.equal(Boolean(turn2.autonomous?.draftSaved), true, "Should persist merged origin + cargo + weight on Turn 2");

  // Turn 3: Customer provides only the destination city ("Deliver to Abuja")
  const turn3 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Princewill Obeten",
    message: "Deliver to Abuja",
    orgId: testOrgId,
  });
  assert.equal(turn3.ok, true);
  assert.ok(turn3.orderReference?.startsWith("PO-2026-"), `Expected PO-2026-xxxx order ref, got ${turn3.orderReference}`);
  assert.ok(turn3.reference?.startsWith("LG-"), `Expected LG-xxxxx shipment ref, got ${turn3.reference}`);
  assert.ok(
    turn3.reply?.includes(turn3.reference!) && turn3.reply?.includes(turn3.orderReference!),
    "Reply must cite the real created Shipment and Order references",
  );

  // Verify database persistence of Order, Shipment, and Orchestrator + Specialist agent_runs
  const { listOrders } = await import("@/lib/queries");
  await runWithOrgScope(testOrgId, async () => {
    const allOrders = await listOrders();
    const matchedOrder = allOrders.find((o) => o.reference === turn3.orderReference);
    assert.ok(matchedOrder, "Order must be persisted in orders table");
    assert.equal(matchedOrder.state, "VALIDATED");
    assert.match(String(matchedOrder.customer), /Princewill/i);

    const shipments = await query<{
      id: string;
      reference: string;
      customer_ref: string;
      origin: Record<string, unknown>;
      destination: Record<string, unknown>;
      cargo: Record<string, unknown>;
    }>(`SELECT id, reference, customer_ref, origin, destination, cargo FROM shipments WHERE upper(reference) = $1 LIMIT 1`, [
      turn3.reference!.toUpperCase(),
    ]);
    assert.equal(shipments.length, 1, "Shipment must be persisted in shipments table");
    assert.equal(shipments[0].customer_ref, turn3.orderReference);
    assert.equal(shipments[0].origin.city, "Lagos");
    assert.equal(shipments[0].destination.city, "Abuja");
    assert.equal(shipments[0].cargo.weight_kg, 450);
    assert.match(String(shipments[0].cargo.description), /medical equipment/i);

    const runs = await query<{ agent: string; status: string; shipment_id: string | null }>(
      `SELECT a.agent, a.status, a.shipment_id FROM agent_runs a ORDER BY a.created_at DESC LIMIT 20`,
    );
    const shipmentRuns = runs.filter((r) => r.shipment_id === shipments[0].id);
    const runAgents = new Set(shipmentRuns.map((r) => r.agent));
    assert.ok(runAgents.has("orchestrator"), "Orchestrator Agent run must be recorded for the shipment");
    assert.ok(runAgents.has("order-management"), "Order Management delegation must be recorded");
    assert.ok(runAgents.has("route-optimization"), "Route Optimization delegation must be recorded");
    assert.ok(runAgents.has("shipment-management"), "Shipment Management delegation must be recorded");
  });
});

test("Telegram Customer Support Agent never logs an order on 'I wanna send a new order' before collecting cities, cargo, and weight, and says 'our team' instead of 'Orchestrator Agent'", async () => {
  const { processOmnichannelSupportTurn } = await import("@/lib/agents/autonomous");

  const testOrgId = "00000000-0000-0000-0000-000000000001";
  const telegramChatId = `tg-strict-gate-${Date.now()}`;

  // Step 1: Customer says "I wanna send a new order" without providing cities, cargo, or weight
  const step1 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Tabs",
    message: "I wanna send a new order",
    orgId: testOrgId,
  });
  assert.equal(step1.ok, true);
  assert.equal(
    step1.orderReference,
    null,
    "Must NOT create an order when customer only says 'I wanna send a new order'",
  );
  assert.equal(
    step1.reference,
    null,
    "Must NOT create a shipment when customer only says 'I wanna send a new order'",
  );
  assert.equal(
    /orchestrat(?:or|ion)\s+agent/i.test(step1.reply ?? ""),
    false,
    "Customer-facing reply must never mention 'Orchestrator Agent'",
  );
  assert.equal(
    /cities are needed/i.test(step1.reply ?? ""),
    false,
    "Must never parse 'cities are needed' as a destination city",
  );

  // Step 2: Customer provides pickup and delivery cities, but still hasn't said WHAT they want to send or the weight
  const step2 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Tabs",
    message: "From Lagos to Abuja",
    orgId: testOrgId,
  });
  assert.equal(step2.ok, true);
  assert.equal(
    step2.orderReference,
    null,
    "Must NOT log the order before the customer states what cargo they want to send and its weight/quantity",
  );
  assert.equal(step2.reference, null);
  assert.equal(Boolean(step2.autonomous?.draftSaved), true);
  assert.equal(
    /orchestrat(?:or|ion)\s+agent/i.test(step2.reply ?? ""),
    false,
    "Customer-facing reply must never mention 'Orchestrator Agent'",
  );

  // Step 3: Customer specifies what they want to send and the weight
  const step3 = await processOmnichannelSupportTurn({
    sourceChannel: "TELEGRAM",
    externalId: telegramChatId,
    displayName: "Tabs",
    message: "Solar inverters, 320kg",
    orgId: testOrgId,
  });
  assert.equal(step3.ok, true);
  assert.ok(
    step3.orderReference?.startsWith("PO-2026-"),
    `Expected order to be logged once cities + cargo + weight are all provided, got ${step3.orderReference}`,
  );
  assert.ok(
    step3.reference?.startsWith("LG-"),
    `Expected shipment to be logged once cities + cargo + weight are all provided, got ${step3.reference}`,
  );
  assert.equal(
    /orchestrat(?:or|ion)\s+agent/i.test(step3.reply ?? ""),
    false,
    "Confirmation reply must say 'our team' and never 'Orchestrator Agent'",
  );
  assert.match(step3.reply ?? "", /\bour team\b/i);
});



