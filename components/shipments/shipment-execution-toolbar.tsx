"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, FileText, Link2, Printer, Receipt, ShieldAlert, Smartphone } from "lucide-react";

export function ShipmentExecutionToolbar({
  shipmentId,
  reference,
  canEdit,
}: {
  shipmentId: string;
  reference: string;
  canEdit: boolean;
}) {
  const [copiedTrack, setCopiedTrack] = useState(false);
  const [driverModalOpen, setDriverModalOpen] = useState(false);
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [vehicleLabel, setVehicleLabel] = useState("");
  const [requireOtp, setRequireOtp] = useState(false);
  const [requirePickupOtp, setRequirePickupOtp] = useState(true);
  const [generatedLink, setGeneratedLink] = useState<{ url: string; otp: string | null; pickupOtp: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const encRef = encodeURIComponent(reference);

  async function copyTrackingLink() {
    const url = `${window.location.origin}/track/${encRef}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedTrack(true);
      setTimeout(() => setCopiedTrack(false), 2000);
    } catch {
      setMsg(`Tracking link: ${url}`);
    }
  }

  async function handleGenerateDriverLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/driver/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentId,
          driverName,
          driverPhone,
          vehicleLabel,
          requireOtp,
          requirePickupOtp,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to create driver link.");
      setGeneratedLink({ url: data.url, otp: data.otp, pickupOtp: data.pickupOtp ?? null });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to create driver link.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickInvoice() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/finance/invoices/from-shipment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shipmentRef: reference, direction: "RECEIVABLE" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to generate invoice.");
      setMsg(`Invoice ${data.invoice.number} created in Finance.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed to generate invoice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ padding: 14, marginBottom: 14, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <details style={{ position: "relative" }}>
          <summary className="btn" style={{ listStyle: "none", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
            <Printer size={14} /> Print Docs ▾
          </summary>
          <div
            className="panel"
            style={{
              position: "absolute",
              top: "calc(100% + 4px)",
              left: 0,
              zIndex: 30,
              minWidth: 210,
              padding: 6,
              display: "grid",
              gap: 4,
              background: "var(--surface, #0f172a)",
            }}
          >
            {[
              ["label", "4×6 Shipping Label"],
              ["waybill", "Waybill / Delivery Note"],
              ["packing-slip", "Packing Slip"],
              ["ebol", "Bill of Lading (eBOL)"],
              ["commercial-invoice", "Commercial Invoice"],
            ].map(([type, label]) => (
              <Link
                key={type}
                href={`/shipments/${encRef}/print/${type}`}
                target="_blank"
                style={{ padding: "6px 10px", borderRadius: 6, fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}
              >
                <FileText size={13} /> {label}
              </Link>
            ))}
          </div>
        </details>

        <button type="button" className="btn" onClick={copyTrackingLink} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {copiedTrack ? <Check size={14} /> : <Link2 size={14} />}
          {copiedTrack ? "Tracking Link Copied" : "Copy Public Tracking Link"}
        </button>

        {canEdit && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => { setDriverModalOpen((v) => !v); setGeneratedLink(null); }}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <Smartphone size={14} /> Driver ePOD Link
            </button>

            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={handleQuickInvoice}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <Receipt size={14} /> Generate Invoice
            </button>

            <Link
              href={`/claims?ref=${encRef}`}
              className="btn"
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <ShieldAlert size={14} /> File Claim
            </Link>
          </>
        )}
      </div>

      {msg && <div style={{ fontSize: 12, color: "var(--ok, #10b981)" }}>{msg}</div>}

      {driverModalOpen && (
        <div style={{ borderTop: "1px solid var(--border, #334155)", paddingTop: 12 }}>
          {generatedLink ? (
            <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
              <div style={{ fontWeight: 600 }}>Driver Trip Link Ready (share via WhatsApp / SMS):</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input className="input font-mono" readOnly value={generatedLink.url} style={{ flex: 1, fontSize: 12 }} />
                <button
                  type="button"
                  className="btn"
                  onClick={() => navigator.clipboard.writeText(generatedLink.url)}
                >
                  <Copy size={13} /> Copy
                </button>
              </div>
              {generatedLink.pickupOtp && (
                <div style={{ padding: 8, borderRadius: 6, background: "rgba(56,189,248,0.12)", border: "1px solid #38bdf8" }}>
                  Warehouse Pickup OTP (anti-double-brokering — dock gives to verified driver):{" "}
                  <strong className="font-mono" style={{ fontSize: 16, letterSpacing: 2 }}>{generatedLink.pickupOtp}</strong>
                </div>
              )}
              {generatedLink.otp && (
                <div style={{ padding: 8, borderRadius: 6, background: "rgba(16,185,129,0.12)", border: "1px solid #10b981" }}>
                  Customer Delivery OTP/PIN (share with recipient only):{" "}
                  <strong className="font-mono" style={{ fontSize: 16, letterSpacing: 2 }}>{generatedLink.otp}</strong>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleGenerateDriverLink} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
              <input className="input" placeholder="Driver name" value={driverName} onChange={(e) => setDriverName(e.target.value)} />
              <input className="input" placeholder="Driver phone" value={driverPhone} onChange={(e) => setDriverPhone(e.target.value)} />
              <input className="input" placeholder="Vehicle / plate" value={vehicleLabel} onChange={(e) => setVehicleLabel(e.target.value)} />
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={requirePickupOtp} onChange={(e) => setRequirePickupOtp(e.target.checked)} />
                Require Pickup OTP (anti-fraud)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <input type="checkbox" checked={requireOtp} onChange={(e) => setRequireOtp(e.target.checked)} />
                Require 6-digit OTP at delivery
              </label>
              <button type="submit" className="btn btn-primary" disabled={busy}>Create Magic Link</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
