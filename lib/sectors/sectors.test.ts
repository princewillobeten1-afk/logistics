import test from "node:test";
import assert from "node:assert/strict";
import { classifyBusinessProfile } from "@/lib/business-config/classifier";
import { LOGISTICS_SECTORS, SECTOR_CATALOG } from "@/lib/business-config/types";
import { handleMcpJsonRpc, LOGISOPS_MCP_TOOLS } from "@/lib/mcp/server";
import { evaluateLfdStatus } from "./drayage";
import { evaluateAsnReceiving } from "./inbound-rma";
import { sequenceLastMileStops } from "./last-mile-routes";
import { buildRateConfirmationNumber, buildTenderSequence } from "./tendering";

test("classifies all 9 US logistics sectors and hybrid multi-sector operators cleanly", () => {
  assert.equal(LOGISTICS_SECTORS.length, 9);
  for (const sector of LOGISTICS_SECTORS) {
    const def = SECTOR_CATALOG[sector];
    assert.ok(def.primaryIdentifierLabel.length > 0);
    assert.ok(def.agentDirectives.length > 0);
    const result = classifyBusinessProfile({
      businessModel: def.defaultArchetype,
      primarySector: sector,
      secondarySectors: sector === "FREIGHT_BROKERAGE_3PL" ? ["INTERMODAL_DRAYAGE"] : [],
      employeeCount: 60,
      vehicleCount: 20,
      warehouseCount: 3,
      branchCount: 2,
      monthlyShipments: 600,
      customerCount: 90,
      carrierCount: 25,
      transportModes: ["ROAD"],
      operatesInternationally: sector === "GLOBAL_FORWARDER_MARITIME",
      requiresCustomsClearance: sector === "GLOBAL_FORWARDER_MARITIME",
      managesThirdPartyClients: sector === "FREIGHT_BROKERAGE_3PL",
    });
    assert.equal(result.primarySector, sector);
    assert.equal(result.primaryIdentifierLabel, def.primaryIdentifierLabel);
    if (sector === "FREIGHT_BROKERAGE_3PL") {
      assert.deepEqual(result.secondarySectors, ["INTERMODAL_DRAYAGE"]);
      assert.ok(result.recommendedConfig.recommendedFeatures.includes("INTERNATIONAL_CUSTOMS"));
    }
  }
});

test("waterfall and broadcast load tendering sequence carriers and generate rate confirmation numbers", () => {
  const now = new Date("2026-12-19T12:00:00Z");
  const waterfall = buildTenderSequence({
    shipmentRef: "LG-49259",
    mode: "WATERFALL",
    timeoutMinutes: 45,
    now,
    candidates: [
      { carrierCode: "chrob", carrierName: "C.H. Robinson", offeredAmountMinor: 185000 },
      { carrierCode: "rxo", carrierName: "RXO Freight", offeredAmountMinor: 192000 },
    ],
  });
  assert.equal(waterfall[0].initialStatus, "OFFERED");
  assert.equal(waterfall[1].initialStatus, "QUEUED");
  assert.equal(waterfall[0].carrierCode, "CHROB");

  const broadcast = buildTenderSequence({
    shipmentRef: "LG-49259",
    mode: "BROADCAST",
    now,
    candidates: [
      { carrierCode: "tql", carrierName: "TQL", offeredAmountMinor: 180000 },
      { carrierCode: "echo", carrierName: "Echo Global", offeredAmountMinor: 180000 },
    ],
  });
  assert.equal(broadcast[0].initialStatus, "OFFERED");
  assert.equal(broadcast[1].initialStatus, "OFFERED");

  const rc = buildRateConfirmationNumber("LG-49259");
  assert.match(rc, /^RC-LG49259-[0-9A-F]{4}$/);
});

test("drayage LFD evaluator flags 24h warning, accruing demurrage, and cleared outgated containers", () => {
  const now = new Date("2026-12-19T12:00:00Z");

  const warn = evaluateLfdStatus(
    {
      container_number: "MSCU1234567",
      last_free_day_at: "2026-12-20T04:00:00Z",
      status: "AT_PORT",
      demurrage_daily_minor: 17500,
    },
    now,
  );
  assert.equal(warn.severity, "WARNING_24H");
  assert.equal(warn.estimatedDemurrageMinor, 0);

  const overdue = evaluateLfdStatus(
    {
      container_number: "MAEU7654321",
      last_free_day_at: "2026-12-17T06:00:00Z",
      status: "AT_PORT",
      demurrage_daily_minor: 20000,
    },
    now,
  );
  assert.equal(overdue.severity, "DEMURRAGE_ACCRUING");
  assert.equal(overdue.estimatedDemurrageMinor, 60000); // 3 days * $200

  const outgated = evaluateLfdStatus(
    {
      container_number: "MAEU7654321",
      last_free_day_at: "2026-12-17T06:00:00Z",
      status: "OUTGATED",
      demurrage_daily_minor: 20000,
    },
    now,
  );
  assert.equal(outgated.severity, "OK");
});

test("inbound ASN receiving detects clean receives vs OS&D quarantine", () => {
  const clean = evaluateAsnReceiving([
    { sku: "SKU-100", expected_qty: 50, received_qty: 50, damaged_qty: 0 },
  ]);
  assert.equal(clean.hasDiscrepancy, false);
  assert.equal(clean.nextStatus, "RECEIVED");

  const osd = evaluateAsnReceiving([
    { sku: "SKU-100", expected_qty: 50, received_qty: 46, damaged_qty: 2 },
    { sku: "SKU-200", expected_qty: 10, received_qty: 12, damaged_qty: 0 },
  ]);
  assert.equal(osd.hasDiscrepancy, true);
  assert.equal(osd.nextStatus, "OSD_QUARANTINE");
  assert.equal(osd.shortageUnits, 4);
  assert.equal(osd.overageUnits, 2);
  assert.equal(osd.damagedUnits, 2);
});

test("last-mile multi-stop sequencer prioritizes promised delivery windows then corridor clustering", () => {
  const ordered = sequenceLastMileStops([
    { shipmentRef: "LG-3", recipientName: "C", address: "500 Oak St", city: "Lagos", windowEnd: "2026-12-19T18:00:00Z" },
    { shipmentRef: "LG-1", recipientName: "A", address: "120 Broad St", city: "Abuja", windowEnd: "2026-12-19T11:00:00Z" },
    { shipmentRef: "LG-2", recipientName: "B", address: "200 Allen Ave", city: "Lagos", windowEnd: "2026-12-19T15:00:00Z" },
  ]);
  assert.deepEqual(
    ordered.map((s) => [s.stopSequence, s.shipmentRef]),
    [
      [1, "LG-1"],
      [2, "LG-2"],
      [3, "LG-3"],
    ],
  );
});

test("LogisOps MCP server responds to initialize and tools/list with all 8 logistics tools", async () => {
  const initRes = await handleMcpJsonRpc("00000000-0000-0000-0000-000000000001", {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
  });
  assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, "logisops-mcp");

  const listRes = await handleMcpJsonRpc("00000000-0000-0000-0000-000000000001", {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
  });
  const tools = (listRes.result as { tools: unknown[] }).tools;
  assert.equal(tools.length, LOGISOPS_MCP_TOOLS.length);
  assert.equal(tools.length, 8);
});
