import assert from "node:assert/strict";
import test from "node:test";
import { prioritizePendingApprovals } from "./escalation";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");

test("Human Escalation: prioritizes ESCALATED_OVERDUE -> EXPIRING_SOON -> EXPIRED -> NORMAL and routes roles", () => {
  const res = prioritizePendingApprovals({
    nowMs: NOW_MS,
    maxAutoSpendMinor: 500_000,
    approvals: [
      {
        id: "a-normal",
        reference: "LG-1",
        summary: "Spend cap override for carrier booking",
        amount_minor: 750_000, // 1.5x cap
        escalate_at: "2026-12-22T18:00:00.000Z",
        expires_at: "2026-12-23T12:00:00.000Z",
      },
      {
        id: "a-expired",
        reference: "LG-2",
        summary: "Cold-chain reefer approval",
        amount_minor: 600_000,
        expires_at: "2026-12-22T10:00:00.000Z", // expired 2h ago
      },
      {
        id: "a-soon",
        reference: "LG-3",
        summary: "Hazmat load approval",
        amount_minor: 550_000,
        escalate_at: "2026-12-22T15:00:00.000Z",
        expires_at: "2026-12-22T13:30:00.000Z", // 1.5h left
      },
      {
        id: "a-overdue",
        reference: "LG-4",
        summary: "Anti-double-brokering fraud hold on carrier",
        amount_minor: 1_000_000, // 2.0x cap
        escalate_at: "2026-12-22T10:00:00.000Z", // overdue 2h
        expires_at: "2026-12-22T20:00:00.000Z",
      },
    ],
  });

  assert.deepEqual(
    res.map((r) => r.id),
    ["a-overdue", "a-soon", "a-expired", "a-normal"],
  );
  assert.equal(res[0].urgency, "ESCALATED_OVERDUE");
  assert.deepEqual(res[0].targetRoles, ["ADMIN"]);
  assert.equal(res[0].spendCapMultiple, 2);

  assert.equal(res[1].urgency, "EXPIRING_SOON");
  assert.deepEqual(res[1].targetRoles, ["ADMIN", "DISPATCHER"]);

  assert.equal(res[2].urgency, "EXPIRED");
  assert.equal(res[3].urgency, "NORMAL");
  assert.deepEqual(res[3].targetRoles, ["APPROVER", "ADMIN"]);
  assert.equal(res[3].spendCapMultiple, 1.5);
});
