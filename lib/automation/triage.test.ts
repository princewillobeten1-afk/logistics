import assert from "node:assert/strict";
import test from "node:test";
import { summarizePipelineHealth, triageDeadWorkItems } from "./triage";

test("Workflow Automation: classifies transient 503/timeout, 401 auth errors, and permanent schema errors accurately", () => {
  const triaged = triageDeadWorkItems([
    { id: "w1", kind: "wpcargo.sync", attempts: 2, last_error: "503 Service Unavailable timeout" },
    { id: "w2", kind: "erp.push", attempts: 1, last_error: "401 Unauthorized: invalid API key" },
    { id: "w3", kind: "planning.plan", attempts: 3, last_error: "ValidationError: missing destination" },
  ]);

  assert.equal(triaged[0].action, "SAFE_AUTO_RETRY");
  assert.equal(triaged[1].action, "FIX_CREDENTIALS");
  assert.equal(triaged[2].action, "ESCALATE_MANUAL");

  const summary = summarizePipelineHealth({
    triagedDeadWork: triaged,
    unverifiedDocumentsCount: 4,
    heldCustomsCount: 1,
    connectors: [
      { name: "WPCargo Main", provider: "wpcargo", status: "ACTIVE", last_error: null },
      { name: "SAP ERP", provider: "sap", status: "ERROR", last_error: "401 Unauthorized" },
    ],
  });

  assert.equal(summary.totalDeadWork, 3);
  assert.equal(summary.safeAutoRetryCount, 1);
  assert.equal(summary.fixCredentialsCount, 1);
  assert.equal(summary.escalateManualCount, 1);
  assert.equal(summary.unverifiedDocumentsCount, 4);
  assert.equal(summary.heldCustomsCount, 1);
  assert.equal(summary.failingConnectorsCount, 1);
  assert.equal(summary.failingConnectors[0].name, "SAP ERP");
});
