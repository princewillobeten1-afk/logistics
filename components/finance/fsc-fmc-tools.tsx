"use client";

import { useState } from "react";
import { Fuel, Scale } from "lucide-react";
import { ACCESSORIAL_CATALOG, checkFmcDdBillingRule, computeFscTotalMinor } from "@/lib/finance/accessorials";

export function FscFmcTools() {
  const [miles, setMiles] = useState("1000");
  const [diesel, setDiesel] = useState("4.50");
  const [peg, setPeg] = useState("1.25");
  const [mpg, setMpg] = useState("6.0");

  const [lastCharge, setLastCharge] = useState("");
  const [issued, setIssued] = useState(new Date().toISOString().slice(0, 10));

  const fsc = computeFscTotalMinor({
    miles: Number(miles) || 0,
    currentDieselPerGal: Number(diesel) || 0,
    basePegPerGal: Number(peg) || 0,
    assumedMpg: Number(mpg) || 6,
  });
  const fmc = lastCharge ? checkFmcDdBillingRule({ lastChargeDateIso: lastCharge, invoiceIssuedIso: issued }) : null;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 14, marginTop: 16 }}>
      <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
          <Fuel size={15} /> Fuel Surcharge (FSC) Formula
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
          <input className="input" type="number" value={miles} onChange={(e) => setMiles(e.target.value)} placeholder="Miles" />
          <input className="input" type="number" step="0.01" value={diesel} onChange={(e) => setDiesel(e.target.value)} placeholder="DOE $/gal" />
          <input className="input" type="number" step="0.01" value={peg} onChange={(e) => setPeg(e.target.value)} placeholder="Base peg" />
          <input className="input" type="number" step="0.1" value={mpg} onChange={(e) => setMpg(e.target.value)} placeholder="MPG" />
        </div>
        <div style={{ fontSize: 13, display: "flex", justifyContent: "space-between", padding: "8px 10px", borderRadius: 6, background: "rgba(16,185,129,0.08)" }}>
          <span><strong>${fsc.perMile.toFixed(4)}</strong> / mile</span>
          <span>Total FSC: <strong style={{ color: "#10b981" }}>${fsc.totalUsd.toFixed(2)}</strong></span>
        </div>
      </div>

      <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
          <Scale size={15} /> FMC 30-Day D&amp;D Billing Rule (46 CFR 541)
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <label style={{ fontSize: 11 }}>
            Last D&amp;D charge date
            <input className="input" type="date" value={lastCharge} onChange={(e) => setLastCharge(e.target.value)} />
          </label>
          <label style={{ fontSize: 11 }}>
            Invoice issued date
            <input className="input" type="date" value={issued} onChange={(e) => setIssued(e.target.value)} />
          </label>
        </div>
        {fmc ? (
          <div style={{ fontSize: 12, padding: 8, borderRadius: 6, border: `1px solid ${fmc.compliant ? "#10b981" : "#ef4444"}`, color: fmc.compliant ? "#10b981" : "#ef4444" }}>
            {fmc.note}
          </div>
        ) : (
          <div style={{ fontSize: 12, opacity: 0.7 }}>Ocean demurrage/detention bills issued &gt;30 days late may be void under FMC rules.</div>
        )}
      </div>

      <div className="panel" style={{ padding: 16, display: "grid", gap: 8, gridColumn: "1 / -1" }}>
        <div style={{ fontWeight: 600, fontSize: 13 }}>Standard Accessorial Benchmark Reference (Audit Guide)</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {ACCESSORIAL_CATALOG.map((a) => (
            <span key={a.code} style={{ fontSize: 11, padding: "4px 8px", borderRadius: 6, border: "1px solid var(--border, #334155)" }}>
              <strong>{a.code}</strong>: {a.benchmark}{a.requiresReceipt ? " · receipt req." : ""}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
