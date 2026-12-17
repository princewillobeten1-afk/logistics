"use client";

import { useState } from "react";
import { Route } from "lucide-react";
import type { PickWaveRecord, WarehouseBinRecord } from "@/lib/guardrails/wms-picking";

export function WmsPickingPanel({
  warehouses,
  initialBins,
  initialWaves,
  canEdit,
}: {
  warehouses: { id: string; name: string }[];
  initialBins: WarehouseBinRecord[];
  initialWaves: PickWaveRecord[];
  canEdit: boolean;
}) {
  const [bins, setBins] = useState<WarehouseBinRecord[]>(initialBins);
  const [waves, setWaves] = useState<PickWaveRecord[]>(initialWaves);
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || "");
  const [zone, setZone] = useState("A");
  const [aisle, setAisle] = useState("1");
  const [rack, setRack] = useState("1");
  const [sku, setSku] = useState("");
  const [qty, setQty] = useState("10");
  const [velocity, setVelocity] = useState<"A" | "B" | "C">("A");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch("/api/guardrails/wms", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) {
      setBins(data.bins);
      setWaves(data.waves);
    }
  }

  async function addBin(e: React.FormEvent) {
    e.preventDefault();
    if (!warehouseId) return;
    setBusy(true);
    try {
      await fetch("/api/guardrails/wms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "bin", warehouseId, zone, aisle: Number(aisle), rack: Number(rack), sku, qtyOnHand: Number(qty), velocityClass: velocity }),
      });
      setSku("");
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function buildWave() {
    if (!warehouseId) return;
    setBusy(true);
    try {
      await fetch("/api/guardrails/wms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "wave", warehouseId, binIds: [], shipmentRefs: [] }),
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      {canEdit && warehouses.length > 0 && (
        <form onSubmit={addBin} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 8 }}>
          <select className="input" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <input className="input" placeholder="Zone (A)" value={zone} onChange={(e) => setZone(e.target.value.toUpperCase())} />
          <input className="input" type="number" min={1} placeholder="Aisle" value={aisle} onChange={(e) => setAisle(e.target.value)} />
          <input className="input" type="number" min={1} placeholder="Rack" value={rack} onChange={(e) => setRack(e.target.value)} />
          <select className="input" value={velocity} onChange={(e) => setVelocity(e.target.value as "A" | "B" | "C")}>
            <option value="A">ABC: A (Fast)</option>
            <option value="B">ABC: B (Med)</option>
            <option value="C">ABC: C (Slow)</option>
          </select>
          <input className="input" placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} />
          <input className="input" type="number" min={0} placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={busy}>Save Bin</button>
          <button type="button" className="btn" disabled={busy} onClick={buildWave}>
            <Route size={13} /> Generate Wave
          </button>
        </form>
      )}

      {waves.length > 0 && (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ fontWeight: 600, fontSize: 13 }}>Recent Optimized Pick Waves (Serpentine S-Shape)</div>
          {waves.slice(0, 5).map((w) => (
            <div key={w.id} style={{ padding: 10, borderRadius: 6, border: "1px solid var(--border, #334155)", fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600 }}>
                <span className="font-mono">{w.wave_number} · {w.stops.length} stops</span>
                <span style={{ color: "#10b981" }}>
                  {w.optimized_walk_m}m (vs {w.naive_walk_m}m naive · {w.saved_pct}% saved)
                </span>
              </div>
              <div style={{ opacity: 0.75, marginTop: 4 }}>
                Path: {w.stops.map((s) => s.binCode).join(" → ")}
              </div>
            </div>
          ))}
        </div>
      )}

      {bins.length === 0 ? (
        <p style={{ opacity: 0.7, fontSize: 13 }}>No warehouse bins configured yet. Add aisle/rack bins to enable serpentine wave picking.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Bin Code</th>
                <th>Warehouse</th>
                <th>Zone / Aisle / Rack</th>
                <th>ABC</th>
                <th>SKU</th>
                <th>On Hand</th>
              </tr>
            </thead>
            <tbody>
              {bins.map((b) => (
                <tr key={b.id}>
                  <td className="font-mono">{b.code}</td>
                  <td>{b.warehouse_name || "—"}</td>
                  <td>{b.zone} / {b.aisle} / {b.rack}</td>
                  <td>{b.velocity_class}</td>
                  <td className="font-mono">{b.sku || "—"}</td>
                  <td>{b.qty_on_hand}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
