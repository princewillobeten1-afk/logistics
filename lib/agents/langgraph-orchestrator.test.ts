import assert from "node:assert/strict";
import test from "node:test";
import { clearGeminiModelCooldowns } from "./gemini-client";
import { runLogisticsOrderGraph } from "./langgraph-orchestrator";
import { query, runWithOrgScope } from "@/lib/db";

test("LangGraph Supervisor (gemini-4-neon) delegates through specialists (gemini-4-hydrogen) and completes order-to-booking", async () => {
  clearGeminiModelCooldowns();
  const testOrgId = "00000000-0000-0000-0000-000000000001";
  const origFetch = globalThis.fetch;
  const savedGemini = process.env.GEMINI_API_KEY;
  const savedProvider = process.env.AI_PROVIDER;
  const calledModels: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const match = url.match(/models\/([^:]+):generateContent/);
    const model = match ? decodeURIComponent(match[1]) : "unknown";
    calledModels.push(model);

    const isSupervisor = model.includes("neon");
    const payloadText = isSupervisor
      ? JSON.stringify({
          nextAgent: "order-management",
          directive: "Proceed to next verified stage in the fulfillment graph.",
          rationale: "Canonical supervisor routing.",
        })
      : JSON.stringify({
          handoffNote: "Verified database mutation completed cleanly and handed back to Orchestrator.",
        });

    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: payloadText }] } }],
        usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 16 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.AI_PROVIDER = "gemini";

    const result = await runLogisticsOrderGraph({
      orgId: testOrgId,
      actorEmail: "ops@example.com",
      sourceChannel: "WEB_FORM_ORDER",
      useLlm: true,
      orderInput: {
        customerName: "Ada Lovelace Logistics",
        customerEmail: "ada@example.com",
        customerPhone: "+2348012345678",
        originCity: "Lagos",
        destinationCity: "Abuja",
        cargoDescription: "Precision robotics modules",
        weightKg: 350,
        quantity: 2,
        preferredMode: "ROAD",
        currency: "NGN",
      },
    });

    assert.ok(result.orderReference?.startsWith("PO-"), "Order reference must be generated");
    assert.ok(result.shipmentReference?.startsWith("LG-"), "Shipment reference must be generated");
    assert.ok(
      result.finalStage === "BOOKED" || result.finalStage === "AWAITING_APPROVAL",
      `Expected BOOKED or AWAITING_APPROVAL, got ${result.finalStage}`,
    );

    // Verify Gemini Neon powered Orchestrator and Gemini Hydrogen powered Specialists
    assert.ok(
      calledModels.some((m) => m === "gemini-4-neon"),
      `Expected gemini-4-neon for Orchestrator, got: ${calledModels.join(", ")}`,
    );
    assert.ok(
      calledModels.some((m) => m === "gemini-4-hydrogen"),
      `Expected gemini-4-hydrogen for Specialists, got: ${calledModels.join(", ")}`,
    );

    // Verify full inter-agent handoff trail
    const agentsSeen = new Set(result.handoffTrail.map((m) => m.fromAgent));
    assert.ok(agentsSeen.has("orchestrator"));
    assert.ok(agentsSeen.has("order-management"));
    assert.ok(agentsSeen.has("warehouse-coordination"));
    assert.ok(agentsSeen.has("route-optimization"));
    assert.ok(agentsSeen.has("carrier-management"));
    assert.ok(agentsSeen.has("customer-communication"));

    // Verify Order and Shipment states are synchronized in the store
    const { listOrders } = await import("@/lib/queries");
    await runWithOrgScope(testOrgId, async () => {
      const orders = await listOrders();
      const matchedOrder = orders.find((o) => o.reference === result.orderReference);
      assert.ok(matchedOrder, "Order must be persisted");
      assert.equal(matchedOrder.state, result.finalStage);

      const shipments = await query<{ reference: string; state: string }>(
        `SELECT reference, state FROM shipments WHERE upper(reference) = $1 LIMIT 1`,
        [result.shipmentReference!.toUpperCase()],
      );
      assert.equal(shipments.length, 1);
      assert.equal(shipments[0].state, result.finalStage);
    });
  } finally {
    globalThis.fetch = origFetch;
    if (savedGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedGemini;
    if (savedProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = savedProvider;
  }
});
