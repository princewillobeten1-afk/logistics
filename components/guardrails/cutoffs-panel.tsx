"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import type { CutoffKind, ShipmentCutoffRecord } from "@/lib/guardrails/cutoffs";

const KINDS: CutoffKind[] = ["DOC_CUTOFF", "VGM", "SI", "ISF_10_2", "CUSTOMS", "AES_EEI", "CY_ERD", "GATE_IN"];

export function CutoffsPanel({
  shipmentId,
  initialCutoffs,
  canEdit,
}: {
  shipmentId: string;
  initialCutoffs: ShipmentCutoffRecord[];
  canEdit: boolean;
}) {
  const [cutoffs, setCutoffs] = useState<ShipmentCutoffRecord[]>(initialCutoffs);
  const [kind, setKind] = useState<CutoffKind>("DOC_CUTOFF");
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch(`/api/guardrails/cutoffs?shipmentId=${encodeURIComponent(shipmentId)}`, { cache: "no-store" });
    const data = await res.json();
    if (data.ok) setCutoffs(data.cutoffs);
  }

  async function addCutoff(e: React.FormEvent) {
    e.preventDefault();
    if (!dueAt) return;
    setBusy(true);
    try {
      await fetch("/api/guardrails/cutoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shipmentId, kind, dueAt: new Date(dueAt).toISOString() }),
      });
      setDueAt("");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function complete(id: string) {
    setBusy(true);
    try {
      await fetch("/api/guardrails/cutoffs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  function badgeColor(u: ShipmentCutoffRecord["urgency"]) {
    if (u === "COMPLETED") return "#10b981";
    if (u === "BREACHED" || u === "CRITICAL_4H") return "#ef4444";
    if (u === "WARN_12H") return "#f59e0b";
    return "#38bdf8";
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {canEdit && (
        <form onSubmit={addCutoff} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as CutoffKind)}>
            {KINDS.map((k) => <option key={k} value={k}>{k.replace(/_/g, " ")}</option>)}
          </select>
          <input className="input" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} required />
          <button type="submit" className="btn btn-primary" disabled={busy}>Add Cutoff Clock</button>
        </form>
      )}
      {cutoffs.length === 0 ? (
        <p style={{ opacity: 0.7, fontSize: 13 }}>No port or documentation cutoff clocks scheduled for this shipment.</p>
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {cutoffs.map((c) => (
            <div key={c.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: 10, borderRadius: 6, border: `1px solid ${badgeColor(c.urgency)}44`, flexWrap: "wrap" }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13 }}>
                  <Clock size={14} style={{ color: badgeColor(c.urgency) }} />
                  <span>{c.kind.replace(/_/g, " ")}</span>
                  <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: `${badgeColor(c.urgency)}22`, color: badgeColor(c.urgency) }}>
                    {c.urgency === "COMPLETED"
                      ? "COMPLETED"
                      : c.urgency === "BREACHED"
                        ? `BREACHED (${Math.abs(c.hours_remaining)}h ago)`
                        : `${c.hours_remaining}h left`}
                  </span>
                </div>
                <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
                  Due: {new Date(c.due_at).toLocaleString()}
                </div>
                {c.missing_docs.length > 0 && !c.completed_at && (
                  <div style={{ fontSize: 11, color: "#f59e0b", display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
                    <AlertTriangle size={12} /> Missing docs: {c.missing_docs.join(", ")}
                  </div>
                )}
              </div>
              {canEdit && !c.completed_at && (
                <button type="button" className="btn" disabled={busy} onClick={() => complete(c.id)}>
                  <CheckCircle2 size={13} /> Mark Filed
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
