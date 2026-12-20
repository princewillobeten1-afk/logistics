"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CheckCircle2, Clock, FilePlus2, Printer, TrendingUp, Wallet } from "lucide-react";
import type { CodRecord, FinanceSummary, InvoiceDirection, InvoiceRecord } from "@/lib/finance/store";

function fmtMoney(minor: number, currency = "USD"): string {
  const val = minor / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.length === 3 ? currency : "USD",
      maximumFractionDigits: 2,
    }).format(val);
  } catch {
    return `${currency} ${val.toFixed(2)}`;
  }
}

export function FinanceWorkspace({
  initialInvoices,
  initialCod,
  initialSummary,
  canEdit,
  defaultCurrency = "USD",
}: {
  initialInvoices: InvoiceRecord[];
  initialCod: CodRecord[];
  initialSummary: FinanceSummary;
  canEdit: boolean;
  defaultCurrency?: string;
}) {
  const [tab, setTab] = useState<"ALL" | "RECEIVABLE" | "PAYABLE" | "COD">("ALL");
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(initialInvoices);
  const [cod, setCod] = useState<CodRecord[]>(initialCod);
  const [summary, setSummary] = useState<FinanceSummary>(initialSummary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New invoice form
  const [direction, setDirection] = useState<InvoiceDirection>("RECEIVABLE");
  const [shipmentRef, setShipmentRef] = useState("");
  const [description, setDescription] = useState("Freight carriage & handling");
  const [amountMajor, setAmountMajor] = useState("");
  const [expectedMajor, setExpectedMajor] = useState("");
  const [taxMajor, setTaxMajor] = useState("0");
  const [currency, setCurrency] = useState(defaultCurrency || summary.currency || "USD");

  async function refresh() {
    const res = await fetch("/api/finance/invoices", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) {
      setInvoices(data.invoices);
      setCod(data.cod);
      setSummary(data.summary);
    }
  }

  async function handleGenerateFromShipment() {
    if (!shipmentRef.trim()) {
      setError("Enter a shipment reference (e.g. LG-49259) to auto-generate.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/finance/invoices/from-shipment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shipmentRef: shipmentRef.trim(), direction, currency }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to generate invoice.");
      setNotice(`Generated ${data.invoice.number} for ${shipmentRef.trim()}.`);
      setShipmentRef("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate invoice.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateManual(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(amountMajor);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError("Enter a valid positive amount.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const exp = expectedMajor.trim() ? Math.round(Number(expectedMajor) * 100) : null;
      const res = await fetch("/api/finance/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          currency,
          taxMinor: Math.round((Number(taxMajor) || 0) * 100),
          expectedMinor: exp,
          lines: [{ description: description || "Freight service", category: "FREIGHT", quantity: 1, unitMinor: Math.round(amt * 100) }],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to create invoice.");
      setNotice(
        data.invoice.state === "DISPUTED"
          ? `Created ${data.invoice.number} — flagged DISPUTED by FAP audit (exceeds expected rate by >5%).`
          : `Created ${data.invoice.number}.`,
      );
      setAmountMajor("");
      setExpectedMajor("");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create invoice.");
    } finally {
      setBusy(false);
    }
  }

  async function generatePayLink(inv: InvoiceRecord) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const provider = inv.currency === "NGN" ? "PAYSTACK" : "STRIPE";
      const res = await fetch(`/api/finance/invoices/${inv.id}/payment-link`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to generate payment link.");
      if (data.url) {
        await navigator.clipboard?.writeText(data.url).catch(() => {});
      }
      setNotice(`${data.provider} (${data.mode}) payment link ready & copied: ${data.url}`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to generate payment link.");
    } finally {
      setBusy(false);
    }
  }

  async function runAudit(inv: InvoiceRecord) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/finance/invoices/${inv.id}/audit`, { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Audit failed.");
      setNotice(
        data.audit.holdReason
          ? `3-Way Audit: ${data.audit.matchStatus} — ${data.audit.holdReason}`
          : `3-Way Audit PASSED (${data.audit.matchStatus}). Safe to release payout.`,
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audit failed.");
    } finally {
      setBusy(false);
    }
  }

  async function markPaid(inv: InvoiceRecord) {
    const remaining = Math.max(0, inv.amount_minor - inv.amount_paid_minor);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/finance/invoices/${inv.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amountMinor: remaining, paymentMethod: "BANK_TRANSFER" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to mark paid.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update invoice.");
    } finally {
      setBusy(false);
    }
  }

  async function markCodRemitted(shipmentId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/finance/cod", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shipmentId, codStatus: "REMITTED" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to update COD.");
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update COD.");
    } finally {
      setBusy(false);
    }
  }

  const visibleInvoices =
    tab === "RECEIVABLE"
      ? invoices.filter((i) => i.direction === "RECEIVABLE")
      : tab === "PAYABLE"
        ? invoices.filter((i) => i.direction === "PAYABLE")
        : invoices;

  const cur = summary.currency || "USD";

  return (
    <div style={{ display: "grid", gap: 18 }}>
      <div className="ui-kpi-grid">
        <div className="ui-kpi-card">
          <div className="ui-kpi-head">
            <span className="ui-kpi-label">Receivable (AR)</span>
            <span className="ui-kpi-icon"><ArrowDownLeft size={15} /></span>
          </div>
          <div className="ui-kpi-value">{fmtMoney(summary.totalReceivableMinor, cur)}</div>
          <div className="ui-kpi-sub">Outstanding: {fmtMoney(summary.outstandingReceivableMinor, cur)}</div>
        </div>
        <div className="ui-kpi-card">
          <div className="ui-kpi-head">
            <span className="ui-kpi-label">Payable (AP / Carriers)</span>
            <span className="ui-kpi-icon"><ArrowUpRight size={15} /></span>
          </div>
          <div className="ui-kpi-value">{fmtMoney(summary.totalPayableMinor, cur)}</div>
          <div className="ui-kpi-sub">Paid: {fmtMoney(summary.paidPayableMinor, cur)}</div>
        </div>
        <div className="ui-kpi-card">
          <div className="ui-kpi-head">
            <span className="ui-kpi-label">Gross Margin</span>
            <span className="ui-kpi-icon"><TrendingUp size={15} /></span>
          </div>
          <div className="ui-kpi-value" style={{ color: summary.grossMarginMinor >= 0 ? "var(--ok)" : "var(--crit)" }}>
            {fmtMoney(summary.grossMarginMinor, cur)} <span style={{ fontSize: 15 }}>({summary.grossMarginPct}%)</span>
          </div>
          <div className="ui-kpi-sub">FAP Disputed: {summary.disputedCount} · Overdue: {summary.overdueCount}</div>
        </div>
        <div className="ui-kpi-card">
          <div className="ui-kpi-head">
            <span className="ui-kpi-label">Cash Conversion (CCC)</span>
            <span className="ui-kpi-icon"><Clock size={15} /></span>
          </div>
          <div className="ui-kpi-value" style={{ color: summary.cccDays > 30 ? "var(--crit)" : "var(--ok)" }}>
            {summary.cccDays}d
          </div>
          <div className="ui-kpi-sub">DSO {summary.dsoDays}d − DPO {summary.dpoDays}d</div>
        </div>
        <div className="ui-kpi-card">
          <div className="ui-kpi-head">
            <span className="ui-kpi-label">COD Held by Drivers</span>
            <span className="ui-kpi-icon"><Wallet size={15} /></span>
          </div>
          <div className="ui-kpi-value">{fmtMoney(summary.codCollectedMinor, cur)}</div>
          <div className="ui-kpi-sub">Pending: {fmtMoney(summary.codPendingMinor, cur)} · Remitted: {fmtMoney(summary.codRemittedMinor, cur)}</div>
        </div>
      </div>

      {error && <div className="ui-alert" data-tone="crit">{error}</div>}
      {notice && <div className="ui-alert" data-tone="ok">{notice}</div>}

      {canEdit && (
        <div className="sec-card">
          <div className="sec-card-head">
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <FilePlus2 size={16} style={{ color: "var(--accent)" }} /> Create Invoice or Carrier Bill (FAP)
            </h2>
            <p>Generate an invoice directly from a shipment or record a manual AR invoice / carrier AP bill.</p>
          </div>
          <form onSubmit={handleCreateManual} className="sec-form-body">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
              <label className="sec-field">
                <span>Document Type</span>
                <select value={direction} onChange={(e) => setDirection(e.target.value as InvoiceDirection)}>
                  <option value="RECEIVABLE">Customer Invoice (AR)</option>
                  <option value="PAYABLE">Carrier Bill (AP / FAP)</option>
                </select>
              </label>
              <label className="sec-field">
                <span>Currency</span>
                <input
                  placeholder="USD, NGN, EUR"
                  value={currency}
                  maxLength={3}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </label>
              <label className="sec-field">
                <span>Shipment Reference</span>
                <input
                  placeholder="e.g. LG-43221"
                  value={shipmentRef}
                  onChange={(e) => setShipmentRef(e.target.value)}
                />
              </label>
              <label className="sec-field">
                <span>Line Description</span>
                <input
                  placeholder="Linehaul freight, customs, etc."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label className="sec-field">
                <span>Billed Amount</span>
                <input
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                />
              </label>
              {direction === "PAYABLE" && (
                <label className="sec-field">
                  <span>Expected Quote (FAP)</span>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={expectedMajor}
                    onChange={(e) => setExpectedMajor(e.target.value)}
                  />
                </label>
              )}
              <label className="sec-field">
                <span>Tax Amount</span>
                <input
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={taxMajor}
                  onChange={(e) => setTaxMajor(e.target.value)}
                />
              </label>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "flex-end", paddingTop: 4 }}>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={handleGenerateFromShipment}>
                Auto-Generate from Shipment
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                Save {direction === "PAYABLE" ? "Carrier Bill" : "Invoice"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="panel" style={{ padding: 20 }}>
        <div style={{ marginBottom: 16 }}>
          <div className="ui-tab-strip">
            {(["ALL", "RECEIVABLE", "PAYABLE", "COD"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="ui-tab-btn"
                data-active={tab === t}
                onClick={() => setTab(t)}
              >
                {t === "ALL"
                  ? `All (${invoices.length})`
                  : t === "RECEIVABLE"
                    ? "Customer AR"
                    : t === "PAYABLE"
                      ? "Carrier AP / FAP"
                      : `COD Ledger (${cod.length})`}
              </button>
            ))}
          </div>
        </div>

        {tab === "COD" ? (
          cod.length === 0 ? (
            <p style={{ opacity: 0.7 }}>No Cash-on-Delivery shipments recorded yet.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Shipment</th>
                    <th>Destination</th>
                    <th>COD Amount</th>
                    <th>COD Status</th>
                    <th>Collected</th>
                    <th>Remitted</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {cod.map((c) => (
                    <tr key={c.shipment_id}>
                      <td className="font-mono">
                        <Link href={`/shipments/${encodeURIComponent(c.reference)}`}>{c.reference}</Link>
                      </td>
                      <td>{c.destination_city}</td>
                      <td>{fmtMoney(c.cod_amount_minor, c.cod_currency)}</td>
                      <td>{c.cod_status.replace(/_/g, " ")}</td>
                      <td>{c.cod_collected_at ? new Date(c.cod_collected_at).toLocaleDateString() : "—"}</td>
                      <td>{c.cod_remitted_at ? new Date(c.cod_remitted_at).toLocaleDateString() : "—"}</td>
                      <td>
                        {canEdit && c.cod_status === "COLLECTED_BY_DRIVER" && (
                          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => markCodRemitted(c.shipment_id)}>
                            <Wallet size={13} /> Mark Remitted
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : visibleInvoices.length === 0 ? (
          <p style={{ opacity: 0.7 }}>No invoices yet. Generate one from a shipment or create one above.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Number</th>
                  <th>Type</th>
                  <th>Shipment</th>
                  <th>Party</th>
                  <th>Total</th>
                  <th>Paid</th>
                  <th>FAP Variance</th>
                  <th>3-Way Match</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleInvoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="font-mono">{inv.number || inv.id.slice(0, 8)}</td>
                    <td>{inv.direction === "PAYABLE" ? "AP Bill" : "AR Invoice"}</td>
                    <td className="font-mono">
                      {inv.shipment_ref ? (
                        <Link href={`/shipments/${encodeURIComponent(inv.shipment_ref)}`}>{inv.shipment_ref}</Link>
                      ) : "—"}
                    </td>
                    <td>{inv.direction === "PAYABLE" ? inv.carrier_name || "—" : inv.customer_name || "—"}</td>
                    <td>{fmtMoney(inv.amount_minor, inv.currency)}</td>
                    <td>{fmtMoney(inv.amount_paid_minor, inv.currency)}</td>
                    <td>
                      {inv.variance_minor !== null ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: inv.variance_minor > 0 ? "var(--alert, #ef4444)" : "var(--ok, #10b981)" }}>
                          {inv.variance_minor > 0 && <AlertTriangle size={12} />}
                          {inv.variance_minor > 0 ? "+" : ""}{fmtMoney(inv.variance_minor, inv.currency)}
                        </span>
                      ) : "—"}
                    </td>
                    <td>
                      {inv.direction === "PAYABLE" ? (
                        <span
                          title={inv.payout_hold_reason || ""}
                          className="ui-badge"
                          data-tone={
                            inv.match_status === "MATCHED" || inv.match_status === "OVERRIDE_APPROVED"
                              ? "ok"
                              : inv.match_status === "VARIANCE" || inv.match_status === "DUPLICATE"
                                ? "crit"
                                : "warn"
                          }
                        >
                          {inv.match_status.replace(/_/g, " ")}
                        </span>
                      ) : "—"}
                    </td>
                    <td>
                      <span
                        className="ui-badge"
                        data-tone={inv.state === "PAID" ? "ok" : inv.state === "DISPUTED" || inv.state === "OVERDUE" ? "crit" : "neutral"}
                      >
                        {inv.state.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <Link href={`/finance/invoices/${inv.id}/print`} target="_blank" className="btn" title="Print invoice">
                        <Printer size={13} /> Print
                      </Link>
                      {canEdit && inv.direction === "RECEIVABLE" && !["PAID", "VOID"].includes(inv.state) && (
                        <button type="button" className="btn" disabled={busy} onClick={() => generatePayLink(inv)}>
                          Pay Link
                        </button>
                      )}
                      {canEdit && inv.direction === "PAYABLE" && !["PAID", "VOID"].includes(inv.state) && (
                        <button type="button" className="btn" disabled={busy} onClick={() => runAudit(inv)}>
                          3-Way Audit
                        </button>
                      )}
                      {canEdit && !["PAID", "VOID"].includes(inv.state) && (
                        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => markPaid(inv)}>
                          <CheckCircle2 size={13} /> Mark Paid
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
