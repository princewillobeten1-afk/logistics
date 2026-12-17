import assert from "node:assert/strict";
import test from "node:test";
import { resetLocalStoreForTests, runWithOrgScope } from "@/lib/db";
import { getSharedMemoryForAgent, resetLocalAgentMemoryForTests } from "@/lib/agents/memory";
import {
  advanceDispatchTask,
  createOrRefreshDispatchTask,
  listDispatchTasksForWorkspace,
  listTeamNotificationsForUser,
  markTeamNotificationsRead,
  resetLocalDispatchAndNotificationsForTests,
  validateSlackWebhookUrl,
} from "@/lib/dispatch/handover";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const SHIP_1 = "33333333-3333-4333-8333-333333333333";

const DISPATCHER_A = {
  id: "44444444-4444-4444-8444-444444444444",
  email: "ops@tenant-a.example",
  name: "Tunde Ade",
  role: "DISPATCHER" as const,
};

const VIEWER_A = {
  id: "55555555-5555-4555-8555-555555555555",
  email: "viewer@tenant-a.example",
  name: "Read Only",
  role: "VIEWER" as const,
};

test("validateSlackWebhookUrl enforces HTTPS and hooks.slack.com allowlist", () => {
  const valid = validateSlackWebhookUrl(
    "https://hooks.slack.com/services/T00000000/B00000000/XXXXXXXXXXXXXXXXXXXX",
  );
  assert.equal(valid.ok, true);

  const httpRejected = validateSlackWebhookUrl(
    "http://hooks.slack.com/services/T00000000/B00000000/XXXX",
  );
  assert.equal(httpRejected.ok, false);

  const ssrfRejected = validateSlackWebhookUrl(
    "https://169.254.169.254/services/T00/B00/XXXX",
  );
  assert.equal(ssrfRejected.ok, false);
});

test("dispatch handover creates idempotent notification, flags >20% weight variance without blocking, transitions to IN_TRANSIT, and updates agent memory", async () => {
  resetLocalStoreForTests();
  resetLocalDispatchAndNotificationsForTests();
  resetLocalAgentMemoryForTests();

  // 1. Booking triggers task + idempotent DISPATCH_READY notification
  await createOrRefreshDispatchTask({
    orgId: ORG_A,
    shipmentId: SHIP_1,
    shipmentRef: "LG-50101",
    orderRef: "PO-2026-50101",
    warehouseCode: "WH-LOS",
    originCity: "Calabar",
    destinationCity: "Lagos",
    cargoDescription: "Clothes and shoes",
    quantity: 5,
    declaredWeightKg: 100,
    carrierName: "DHL Freight Nigeria",
    skipExternalFanout: true,
  });

  // Duplicate call must NOT emit a second notification
  await createOrRefreshDispatchTask({
    orgId: ORG_A,
    shipmentId: SHIP_1,
    shipmentRef: "LG-50101",
    orderRef: "PO-2026-50101",
    warehouseCode: "WH-LOS",
    declaredWeightKg: 100,
    skipExternalFanout: true,
  });

  const inboxInitial = await listTeamNotificationsForUser({
    id: DISPATCHER_A.id,
    orgId: ORG_A,
    role: DISPATCHER_A.role,
  });
  assert.equal(inboxInitial.unreadCount, 1);
  assert.equal(inboxInitial.notifications[0]?.kind, "DISPATCH_READY");

  // 2. VIEWER role is rejected from advancing dispatch
  await assert.rejects(
    () =>
      advanceDispatchTask({
        orgId: ORG_A,
        shipmentId: SHIP_1,
        shipmentRef: "LG-50101",
        nextStatus: "PICKING",
        actor: VIEWER_A,
        skipExternalFanout: true,
      }),
    /Permission denied/,
  );

  // 3. Warehouse floor flow: PICKING -> PACKED (with 140 kg vs 100 kg declared = +40%) -> DISPATCHED
  const pickRes = await advanceDispatchTask({
    orgId: ORG_A,
    shipmentId: SHIP_1,
    shipmentRef: "LG-50101",
    nextStatus: "PICKING",
    actor: DISPATCHER_A,
    skipExternalFanout: true,
  });
  assert.equal(pickRes.task.status, "PICKING");

  const packRes = await advanceDispatchTask({
    orgId: ORG_A,
    shipmentId: SHIP_1,
    shipmentRef: "LG-50101",
    nextStatus: "PACKED",
    actor: DISPATCHER_A,
    packageCount: 3,
    actualWeightKg: 140,
    sealNumber: "SEAL-881",
    skipExternalFanout: true,
  });
  assert.equal(packRes.task.status, "PACKED");
  assert.equal(packRes.weightVarianceFlagged, true);

  const dispRes = await advanceDispatchTask({
    orgId: ORG_A,
    shipmentId: SHIP_1,
    shipmentRef: "LG-50101",
    nextStatus: "DISPATCHED",
    actor: DISPATCHER_A,
    trackingRef: "AWB-774411",
    handoverNotes: "Loaded onto Truck LOS-102 at Bay 2",
    skipExternalFanout: true,
  });
  assert.equal(dispRes.task.status, "DISPATCHED");
  assert.equal(dispRes.shipmentState, "IN_TRANSIT");
  assert.equal(dispRes.task.trackingRef, "AWB-774411");

  // 4. Shared agent memory captured the warehouse handover for the Orchestrator
  await runWithOrgScope(ORG_A, async () => {
    const mem = await getSharedMemoryForAgent({
      agentId: "orchestrator",
      shipmentId: SHIP_1,
    });
    assert.ok(
      mem.focusShipmentMemories.some((m) => m.summary.includes("DISPATCHED")),
      "Orchestrator must see verified warehouse dispatch memory",
    );
  });

  // 5. Mark read updates unreadCount, and ORG_B sees zero rows
  const inboxAfter = await listTeamNotificationsForUser({
    id: DISPATCHER_A.id,
    orgId: ORG_A,
    role: DISPATCHER_A.role,
  });
  assert.equal(inboxAfter.unreadCount, 3); // DISPATCH_READY, EXCEPTION_RAISED (weight variance), ORDER_DISPATCHED
  await markTeamNotificationsRead(
    { id: DISPATCHER_A.id, orgId: ORG_A, role: DISPATCHER_A.role },
    { markAll: true },
  );
  const inboxRead = await listTeamNotificationsForUser({
    id: DISPATCHER_A.id,
    orgId: ORG_A,
    role: DISPATCHER_A.role,
  });
  assert.equal(inboxRead.unreadCount, 0);

  const orgBTasks = await listDispatchTasksForWorkspace(ORG_B);
  const orgBInbox = await listTeamNotificationsForUser({
    id: DISPATCHER_A.id,
    orgId: ORG_B,
    role: "ADMIN",
  });
  assert.equal(orgBTasks.length, 0);
  assert.equal(orgBInbox.notifications.length, 0);
});
