"use client";

import { useState } from "react";
import { Calculator } from "lucide-react";
import { calculateMultiModeDim, calculateNmfc13TierClass, type DimMode } from "@/lib/catalog/rating";

export function DimNmfcCalculator() {
  const [mode, setMode] = useState<DimMode>("PARCEL_IN_139");
  const [l, setL] = useState("18");
  const [w, setW] = useState("14");
  const [h, setH] = useState("10");
  const [wt, setWt] = useState("6");

  // LTL NMFC 13-tier (inches / lb)
  const [pl, setPl] = useState("48");
  const [pw, setPw] = useState("40");
  const [ph, setPh] = useState("36");
  const [pwt, setPwt] = useState("330");

  const isImperial = mode === "PARCEL_IN_139" || mode === "PARCEL_IN_166";
  const dim = calculateMultiModeDim({
    mode,
    length: Number(l) || 0,
    width: Number(w) || 0,
    height: Number(h) || 0,
    actualWeight: Number(wt) || 0,
  });
  const nmfc = calculateNmfc13TierClass({
    lengthIn: Number(pl) || 0,
    widthIn: Number(pw) || 0,
    heightIn: Number(ph) || 0,
    totalWeightLb: Number(pwt) || 0,
  });

  return (
    <div className="sec-grid-2" style={{ marginBottom: 16 }}>
      <div className="sec-card">
        <div className="sec-card-head">
          <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Calculator size={15} /> Multi-Mode DIM Weight Calculator
          </h2>
          <p>{dim.divisorLabel}</p>
        </div>
        <div className="sec-form-body">
          <label className="sec-field">
            <span>Carrier Mode &amp; Divisor</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as DimMode)}>
              <option value="PARCEL_IN_139">Parcel Imperial — 139 in³/lb (USPS / FedEx / UPS / DHL)</option>
              <option value="PARCEL_IN_166">Parcel Retail Imperial — 166 in³/lb</option>
              <option value="PARCEL_CM_5000">Parcel Metric — 5,000 cm³/kg</option>
              <option value="AIR_CM_6000">Air Freight — 6,000 cm³/kg (166.67 kg/CBM)</option>
              <option value="EU_ROAD_333">EU Road Groupage — 333 kg/CBM</option>
            </select>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
            <label className="sec-field">
              <span>L ({isImperial ? "in" : "cm"})</span>
              <input type="number" step="0.1" value={l} onChange={(e) => setL(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>W ({isImperial ? "in" : "cm"})</span>
              <input type="number" step="0.1" value={w} onChange={(e) => setW(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>H ({isImperial ? "in" : "cm"})</span>
              <input type="number" step="0.1" value={h} onChange={(e) => setH(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>Wt ({dim.unit})</span>
              <input type="number" step="0.1" value={wt} onChange={(e) => setWt(e.target.value)} />
            </label>
          </div>
          <div style={{ fontSize: 13, display: "flex", justifyContent: "space-between", padding: "10px 12px", borderRadius: 8, background: "rgba(16,185,129,0.08)", border: "1px solid rgba(16,185,129,0.22)" }}>
            <span>DIM: <strong>{dim.dimWeight} {dim.unit}</strong></span>
            <span>Billable: <strong style={{ color: "var(--ok)" }}>{dim.chargeableWeight} {dim.unit}</strong></span>
          </div>
        </div>
      </div>

      <div className="sec-card">
        <div className="sec-card-head">
          <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Calculator size={15} /> LTL NMFC 13-Tier Density Class
          </h2>
          <p>NMFTA Docket 2025-1 / 2026-2 standardized density scale.</p>
        </div>
        <div className="sec-form-body">
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
            <label className="sec-field">
              <span>L (in)</span>
              <input type="number" value={pl} onChange={(e) => setPl(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>W (in)</span>
              <input type="number" value={pw} onChange={(e) => setPw(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>H (in)</span>
              <input type="number" value={ph} onChange={(e) => setPh(e.target.value)} />
            </label>
            <label className="sec-field">
              <span>Wt (lb)</span>
              <input type="number" value={pwt} onChange={(e) => setPwt(e.target.value)} />
            </label>
          </div>
          {nmfc ? (
            <div style={{ fontSize: 13, display: "flex", justifyContent: "space-between", padding: "10px 12px", borderRadius: 8, background: "rgba(56,189,248,0.08)", border: "1px solid rgba(56,189,248,0.22)" }}>
              <span>{nmfc.volumeCuFt} ft³ · <strong>{nmfc.densityLbPerCuFt} lb/ft³</strong></span>
              <span>Class <strong style={{ color: "#38bdf8", fontSize: 15 }}>{nmfc.freightClass}</strong></span>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>Enter pallet dimensions (inches) &amp; total weight (lb).</div>
          )}
        </div>
      </div>
    </div>
  );
}
