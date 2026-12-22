import assert from "node:assert/strict";
import test from "node:test";
import { auditFinancialHealth, evaluateShipmentMargin } from "./audit";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");

test("Financial Management: flags UNDERWATER_LOAD when carrier buy cost exceeds sell revenue", () => {
  const res = evaluateShipmentMargin({
    sellRevenueMinor: 200_000,
    buyCostMinor: 235_000,
    primarySector: "FREIGHT_BROKERAGE_3PL",
  });
  assert.equal(res.status, "UNDERWATER_LOAD");
  assert.equal(res.grossProfitMinor, -35_000);
  assert.ok(res.warning?.includes("UNDERWATER_LOAD"));
});

test("Financial Management: checks sector-calibrated gross margin benchmarks", () => {
  const compressed = evaluateShipmentMargin({
    sellRevenueMinor: 200_000,
    buyCostMinor: 188_000, // 6% GM < 12% brokerage benchmark
    primarySector: "FREIGHT_BROKERAGE_3PL",
  });
  assert.equal(compressed.status, "MARGIN_COMPRESSION");
  assert.equal(compressed.grossMarginPct, 6);

  const healthy = evaluateShipmentMargin({
    sellRevenueMinor: 200_000,
    buyCostMinor: 168_000, // 16% GM >= 12%
    primarySector: "FREIGHT_BROKERAGE_3PL",
  });
  assert.equal(healthy.status, "HEALTHY");
  assert.equal(healthy.warning, null);
});

test("Financial Management: audits FAP payout holds, overdue AR invoices, and overdue COD remittances", () => {
  const audit = auditFinancialHealth({
    nowMs: NOW_MS,
    invoices: [
      {
        id: "inv-1",
        number: "AP-1001",
        direction: "PAYABLE",
        state: "ISSUED",
        amount_minor: 320_000,
        currency: "USD",
        fap_flagged: true,
        match_status: "VARIANCE",
      },
      {
        id: "inv-2",
        number: "AR-2001",
        direction: "RECEIVABLE",
        state: "ISSUED",
        amount_minor: 450_000,
        currency: "USD",
        due_at: "2026-12-10T00:00:00.000Z", // 12 days overdue
      },
      {
        id: "inv-3",
        number: "AR-2002",
        direction: "RECEIVABLE",
        state: "PAID",
        amount_minor: 150_000,
        currency: "USD",
        due_at: "2026-12-01T00:00:00.000Z", // already paid -> not overdue
      },
    ],
    codShipments: [
      {
        reference: "LG-COD-1",
        state: "DELIVERED",
        cod_amount_minor: 25_000_000,
        cod_status: "COLLECTED",
        updated_at: "2026-12-19T12:00:00.000Z", // 72h unremitted > 48h
      },
      {
        reference: "LG-COD-2",
        state: "DELIVERED",
        cod_amount_minor: 10_000_000,
        cod_status: "REMITTED",
        updated_at: "2026-12-18T12:00:00.000Z",
      },
    ],
  });

  assert.equal(audit.fapBlockedPayables.length, 1);
  assert.equal(audit.fapBlockedPayables[0].number, "AP-1001");
  assert.equal(audit.overdueReceivables.length, 1);
  assert.equal(audit.overdueReceivables[0].number, "AR-2001");
  assert.equal(audit.overdueReceivables[0].daysOverdue, 12);
  assert.equal(audit.overdueCodRemittances.length, 1);
  assert.equal(audit.overdueCodRemittances[0].reference, "LG-COD-1");
  assert.equal(audit.totalActionItems, 3);
});
