"use client";

import { useState } from "react";
import { ArrowLeftRight, CheckCircle2 } from "lucide-react";
import type { BackhaulOpportunity } from "@/lib/guardrails/backhaul";

export function BackhaulPanel({
  initialOpportunities,
  canEdit,
}: {
  initialOpportunities: BackhaulOpportunity[];
  canEdit: boolean;
}) {
  const [items, setItems] = useState<BackhaulOpportunity[]>(initialOpportunities);
  const [accepted, setAccepted] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  async function accept(op: BackhaulOpportunity) {
    setBusy(true);
    try {
      const res = await fetch("/api/guardrails/backhaul", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(op),
      });
      if (res.ok) {
        setAccepted((prev) => new Set(prev).add(`${op.inboundId}:${op.outboundId}`));
      }
    } finally {
      setBusy(false);
    }
  }

  async function refresh() {
    setBusy(true);
    try {
      const res = await fetch("/api/guardrails/backhaul", { cache: "no-store" });
      const data = await res.json();
      if (data.ok) setItems(data.opportunities);
    } finally {
      setBusy(false);
    }
  }

  const totalSaved = items.reduce((sum, i) => sum + i.savedEmptyKm, 0);

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13 }}>
        <span>
          <ArrowLeftRight size={14} style={{ display: "inline", marginRight: 6 }} />
          <strong>{items.length}</strong> backhaul pairs detected · up to{" "}
          <strong style={{ color: "#10b981" }}>{totalSaved.toLocaleString()} empty km</strong> savable
        </span>
        <button type="button" className="btn" disabled={busy} onClick={refresh}>Rescan Lanes</button>
      </div>
      {items.length === 0 ? (
        <p style={{ opacity: 0.7, fontSize: 13 }}>
          No backhaul pairs found within 120 km right now. As more inbound and outbound shipments enter overlapping hubs, matches appear automatically.
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Inbound Load</th>
                <th>Outbound Reload</th>
                <th>Deadhead</th>
                <th>Empty km Saved</th>
                <th>Reason</th>
                {canEdit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {items.map((op) => {
                const key = `${op.inboundId}:${op.outboundId}`;
                const isDone = accepted.has(key);
                return (
                  <tr key={key}>
                    <td><span className="font-mono">{op.inboundRef}</span><div style={{ fontSize: 11, opacity: 0.7 }}>{op.inboundLane}</div></td>
                    <td><span className="font-mono">{op.outboundRef}</span><div style={{ fontSize: 11, opacity: 0.7 }}>{op.outboundLane}</div></td>
                    <td>{op.deadheadKm} km</td>
                    <td style={{ color: "#10b981", fontWeight: 700 }}>+{op.savedEmptyKm} km</td>
                    <td style={{ fontSize: 12 }}>{op.matchReason}</td>
                    {canEdit && (
                      <td>
                        <button type="button" className={`btn ${isDone ? "" : "btn-primary"}`} disabled={busy || isDone} onClick={() => accept(op)}>
                          <CheckCircle2 size={13} /> {isDone ? "Paired" : "Pair Load"}
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
