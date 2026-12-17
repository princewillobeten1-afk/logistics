"use client";

import { useState } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import type { ClaimKind, ClaimRecord, ClaimState } from "@/lib/claims/store";

const KINDS: ClaimKind[] = ["DAMAGE", "LOSS", "SHORTAGE", "DELAY", "TEMPERATURE", "OTHER"];
const STATES: ClaimState[] = ["OPEN", "UNDER_REVIEW", "APPROVED", "REJECTED", "SETTLED", "CLOSED"];

function fmt(minor: number | null, currency: string | null) {
  if (minor === null) return "—";
  const cur = currency || "USD";
  return `${cur} ${(minor / 100).toFixed(2)}`;
}

export function ClaimsWorkspace({
  initialClaims,
  canEdit,
  initialShipmentRef = "",
}: {
  initialClaims: ClaimRecord[];
  canEdit: boolean;
  initialShipmentRef?: string;
}) {
  const [claims, setClaims] = useState<ClaimRecord[]>(initialClaims);
  const [shipmentRef, setShipmentRef] = useState(initialShipmentRef);
  const [kind, setKind] = useState<ClaimKind>("DAMAGE");
  const [amountMajor, setAmountMajor] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/claims", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) setClaims(data.claims);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!shipmentRef.trim()) {
      setError("Shipment reference is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentRef: shipmentRef.trim(),
          kind,
          currency,
          amountMinor: amountMajor.trim() ? Math.round(Number(amountMajor) * 100) : null,
          description: description.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to file claim.");
      setShipmentRef("");
      setAmountMajor("");
      setDescription("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to file claim.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStateChange(id: string, state: ClaimState, amountMinor: number | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/claims/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          state,
          settledMinor: state === "SETTLED" ? amountMinor ?? 0 : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to update claim.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update claim.");
    } finally {
      setBusy(false);
    }
  }

  const openCount = claims.filter((c) => ["OPEN", "UNDER_REVIEW"].includes(c.state)).length;
  const settledCount = claims.filter((c) => c.state === "SETTLED").length;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, opacity: 0.7 }}>Total Claims</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{claims.length}</div>
        </div>
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, opacity: 0.7 }}>Open / Under Review</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{openCount}</div>
        </div>
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontSize: 12, opacity: 0.7 }}>Settled</div>
          <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4, color: "var(--ok, #10b981)" }}>{settledCount}</div>
        </div>
      </div>

      {error && (
        <div className="panel" style={{ padding: 12, borderColor: "var(--alert, #ef4444)", color: "var(--alert, #ef4444)" }}>
          {error}
        </div>
      )}

      {canEdit && (
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, fontWeight: 600 }}>
            <ShieldAlert size={16} /> File Cargo Claim
          </div>
          <form onSubmit={handleCreate} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
            <input className="input" placeholder="Shipment ref (e.g. LG-49259)" value={shipmentRef} onChange={(e) => setShipmentRef(e.target.value)} required />
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as ClaimKind)}>
              {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <input className="input" type="number" step="0.01" placeholder="Claimed amount" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} />
            <input className="input" maxLength={3} placeholder="Currency" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
            <input className="input" placeholder="Incident summary / damage notes" value={description} onChange={(e) => setDescription(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={busy}>Submit Claim</button>
          </form>
        </div>
      )}

      <div className="panel" style={{ padding: 16 }}>
        {claims.length === 0 ? (
          <p style={{ opacity: 0.7 }}>No cargo claims recorded.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Shipment</th>
                  <th>Kind</th>
                  <th>Claimed</th>
                  <th>Settled</th>
                  <th>Description</th>
                  <th>Opened</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((c) => (
                  <tr key={c.id}>
                    <td className="font-mono">
                      {c.shipment_ref ? (
                        <Link href={`/shipments/${encodeURIComponent(c.shipment_ref)}`}>{c.shipment_ref}</Link>
                      ) : c.shipment_id.slice(0, 8)}
                    </td>
                    <td>{c.kind}</td>
                    <td>{fmt(c.amount_minor, c.currency)}</td>
                    <td>{fmt(c.settled_minor, c.currency)}</td>
                    <td style={{ maxWidth: 280 }}>{c.description || "—"}</td>
                    <td>{new Date(c.opened_at).toLocaleDateString()}</td>
                    <td>
                      {canEdit ? (
                        <select
                          className="input"
                          value={c.state}
                          disabled={busy}
                          onChange={(e) => handleStateChange(c.id, e.target.value as ClaimState, c.amount_minor)}
                        >
                          {STATES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                        </select>
                      ) : (
                        c.state.replace(/_/g, " ")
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
