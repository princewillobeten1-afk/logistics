"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { CarrierRateRecord, RateBasis } from "@/lib/rates/store";

export function RateCardsPanel({
  initialRates,
  carriers,
  canEdit,
}: {
  initialRates: CarrierRateRecord[];
  carriers: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const [rates, setRates] = useState<CarrierRateRecord[]>(initialRates);
  const [carrierId, setCarrierId] = useState(carriers[0]?.id || "");
  const [mode, setMode] = useState("ROAD");
  const [originRegion, setOriginRegion] = useState("");
  const [destinationRegion, setDestinationRegion] = useState("");
  const [basis, setBasis] = useState<RateBasis>("PER_KG");
  const [amountMajor, setAmountMajor] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [transitHours, setTransitHours] = useState("");
  const [contracted, setContracted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/carriers/rates", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) setRates(data.rates);
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!carrierId) {
      setError("Select a carrier first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/carriers/rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrierId,
          mode,
          originRegion,
          destinationRegion,
          basis,
          amountMinor: Math.round(Number(amountMajor || 0) * 100),
          currency,
          transitHours: transitHours ? Number(transitHours) : null,
          contracted,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to save rate.");
      setAmountMajor("");
      setOriginRegion("");
      setDestinationRegion("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save rate.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    try {
      await fetch(`/api/carriers/rates?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {error && <div style={{ color: "var(--alert, #ef4444)", fontSize: 13 }}>{error}</div>}
      {canEdit && carriers.length > 0 && (
        <form onSubmit={handleAdd} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))", gap: 8 }}>
          <select className="input" value={carrierId} onChange={(e) => setCarrierId(e.target.value)}>
            {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="ROAD">ROAD</option>
            <option value="AIR">AIR</option>
            <option value="OCEAN">OCEAN</option>
            <option value="RAIL">RAIL</option>
            <option value="COURIER">COURIER</option>
          </select>
          <input className="input" placeholder="Origin city/region (*)" value={originRegion} onChange={(e) => setOriginRegion(e.target.value)} />
          <input className="input" placeholder="Dest city/region (*)" value={destinationRegion} onChange={(e) => setDestinationRegion(e.target.value)} />
          <select className="input" value={basis} onChange={(e) => setBasis(e.target.value as RateBasis)}>
            <option value="FLAT">FLAT</option>
            <option value="PER_KG">PER KG</option>
            <option value="PER_KM">PER KM</option>
            <option value="PER_CBM">PER CBM</option>
          </select>
          <input className="input" type="number" step="0.01" placeholder="Rate" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
          <input className="input" maxLength={3} placeholder="CUR" value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          <input className="input" type="number" placeholder="Transit hrs" value={transitHours} onChange={(e) => setTransitHours(e.target.value)} />
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
            <input type="checkbox" checked={contracted} onChange={(e) => setContracted(e.target.checked)} />
            Contracted
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>Add Rate</button>
        </form>
      )}
      {rates.length === 0 ? (
        <p style={{ opacity: 0.7, fontSize: 13 }}>No contracted carrier rate cards configured yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Carrier</th>
                <th>Mode</th>
                <th>Lane</th>
                <th>Basis</th>
                <th>Rate</th>
                <th>Transit</th>
                <th>Type</th>
                {canEdit && <th></th>}
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={r.id}>
                  <td>{r.carrier_name || r.carrier_id.slice(0, 8)}</td>
                  <td>{r.mode}</td>
                  <td>{(r.origin_region || "*")} → {(r.destination_region || "*")}</td>
                  <td>{r.basis}</td>
                  <td>{r.currency} {(r.amount_minor / 100).toFixed(2)}</td>
                  <td>{r.transit_hours ? `${r.transit_hours}h` : "—"}</td>
                  <td>{r.contracted ? "Contract" : "Spot"}</td>
                  {canEdit && (
                    <td>
                      <button type="button" className="btn" disabled={busy} onClick={() => handleDelete(r.id)}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
