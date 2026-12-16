import assert from "node:assert/strict";
import test from "node:test";
import { runWithOrgScope } from "@/lib/db";
import {
  compactContextSnapshot,
  getSharedMemoryForAgent,
  recordAgentMemory,
  recordSharedExecutionState,
  resetLocalAgentMemoryForTests,
} from "@/lib/agents/memory";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const SHIP_1 = "33333333-3333-4333-8333-333333333333";

test("shared memory scopes specialists to their domain + target shipment while orchestrator sees all domains", async () => {
  resetLocalAgentMemoryForTests();

  await runWithOrgScope(ORG_A, async () => {
    await recordAgentMemory({
      shipmentId: SHIP_1,
      shipmentRef: "LG-90001",
      agentId: "warehouse-coordination",
      scope: "TOOL_RESULT",
      importance: 7,
      summary: "Reserved 10 units at WH-LOS for LG-90001.",
      payload: { mutations: ["inventory.reserve(WH-LOS:10)"] },
    });

    await recordAgentMemory({
      agentId: "financial-management",
      scope: "DECISION",
      importance: 8,
      summary: "Flagged Q4 FX variance on EUR/NGN corridor.",
    });

    await recordSharedExecutionState({
      threadId: "order-test-1",
      shipmentId: SHIP_1,
      shipmentRef: "LG-90001",
      orderRef: "PO-2026-9001",
      stage: "PLANNED",
      summary: "Planned ROAD corridor Lagos -> Abuja with DHL-NG.",
      mutations: ["shipment_legs.upsert(seq=1,mode=ROAD)"],
    });

    // Warehouse specialist should see SHIP_1 artifacts + orchestration, NOT unrelated financial decision
    const whMem = await getSharedMemoryForAgent({
      agentId: "warehouse-coordination",
      shipmentId: SHIP_1,
    });
    assert.equal(whMem.scopeMode, "specialist_domain");
    assert.equal(whMem.focusShipmentMemories.length, 2);
    assert.equal(
      whMem.recentDecisionsAndArtifacts.some((m) => m.domain === "financial"),
      false,
      "Warehouse specialist should not be overwhelmed with unrelated financial memory",
    );

    // Orchestrator sees cross-domain decisions + execution state + shipment artifacts
    const orchMem = await getSharedMemoryForAgent({
      agentId: "orchestrator",
      shipmentId: SHIP_1,
    });
    assert.equal(orchMem.scopeMode, "orchestrator_global");
    assert.equal(orchMem.focusShipmentMemories.length, 2);
    assert.equal(
      orchMem.recentDecisionsAndArtifacts.some((m) => m.domain === "financial"),
      true,
      "Orchestrator must see cross-domain decisions and artifacts",
    );
  });

  // Strict multi-tenant isolation: ORG_B sees zero memories from ORG_A
  await runWithOrgScope(ORG_B, async () => {
    const orgBMem = await getSharedMemoryForAgent({
      agentId: "orchestrator",
      shipmentId: SHIP_1,
    });
    assert.equal(orgBMem.focusShipmentMemories.length, 0);
    assert.equal(orgBMem.recentDecisionsAndArtifacts.length, 0);
  });
});

test("compactContextSnapshot bounds oversized arrays while preserving protected keys", () => {
  const bigSnapshot: Record<string, unknown> = {
    tenantWorkspaceId: ORG_A,
    focusShipment: { reference: "LG-90001", state: "PLANNED" },
    sharedMemory: { scopeMode: "specialist_domain", focusShipmentMemories: [{ summary: "Reserved stock" }] },
    activePolicy: { version: 1 },
    openExceptions: [{ id: "exc-1", kind: "DELAY" }],
    customers: Array.from({ length: 100 }, (_, i) => ({
      code: `CUST-${i}`,
      name: `Enterprise Customer Number ${i} With Extra Padding Text To Exceed Context Budget`,
      notes: "x".repeat(120),
    })),
  };

  const compacted = compactContextSnapshot(bigSnapshot, { maxChars: 2_500 });
  assert.ok(JSON.stringify(compacted).length <= 2_500);
  assert.deepEqual(compacted.focusShipment, bigSnapshot.focusShipment);
  assert.deepEqual(compacted.sharedMemory, bigSnapshot.sharedMemory);
  assert.deepEqual(compacted.openExceptions, bigSnapshot.openExceptions);
  assert.ok((compacted.customers as unknown[]).length <= 10);
  assert.ok((compacted.customers as unknown[]).length < 100);
});
