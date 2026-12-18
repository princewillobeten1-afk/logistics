"use client";

import { useState } from "react";
import { Scale } from "lucide-react";
import { estimateCargoLiabilityCap, type LiabilityRegime } from "@/lib/claims/liability";

export function LiabilityCalculator() {
  const [regime, setRegime] = useState<LiabilityRegime>("COGSA");
  const [weightKg, setWeightKg] = useState("500");
  const [packages, setPackages] = useState("1");
  const [claimedUsd, setClaimedUsd] = useState("50000");

  const est = estimateCargoLiabilityCap({
    regime,
    weightKg: Number(weightKg) || 0,
    packages: Number(packages) || 1,
    claimedUsd: Number(claimedUsd) || 0,
  });

  return (
    <div className="panel" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 10 }}>
      <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
        <Scale size={15} /> Statutory Cargo Liability Cap &amp; Notice-Deadline Estimator
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
        <select className="input" value={regime} onChange={(e) => setRegime(e.target.value as LiabilityRegime)}>
          <option value="COGSA">U.S. COGSA (Ocean — $500/pkg)</option>
          <option value="HAGUE_VISBY">Hague-Visby (Intl Ocean — SDR)</option>
          <option value="MONTREAL_MC99">Montreal MC99 (Air — 26 SDR/kg)</option>
          <option value="CMR">CMR (Intl Road — 8.33 SDR/kg)</option>
          <option value="CARMACK_LTL">Carmack LTL ($0.50/lb)</option>
          <option value="CARMACK_FTL">Carmack FTL ($100k/load)</option>
        </select>
        <input className="input" type="number" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="Gross weight (kg)" />
        <input className="input" type="number" min={1} value={packages} onChange={(e) => setPackages(e.target.value)} placeholder="BOL package count" />
        <input className="input" type="number" value={claimedUsd} onChange={(e) => setClaimedUsd(e.target.value)} placeholder="Claimed value (USD)" />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10, fontSize: 13, padding: 10, borderRadius: 6, background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.3)" }}>
        <div>
          <div style={{ fontSize: 11, opacity: 0.7 }}>STATUTORY MAX CAP</div>
          <strong style={{ fontSize: 18 }}>${est.statutoryCapUsd.toLocaleString()}</strong>
          <div style={{ fontSize: 11, opacity: 0.8 }}>{est.capFormula}</div>
        </div>
        <div>
          <div style={{ fontSize: 11, opacity: 0.7 }}>UNINSURED SHORTFALL</div>
          <strong style={{ fontSize: 18, color: est.shortfallUsd > 0 ? "#ef4444" : "#10b981" }}>
            ${est.shortfallUsd.toLocaleString()}
          </strong>
          <div style={{ fontSize: 11, opacity: 0.8 }}>{est.unbreakable ? "Unbreakable treaty cap" : "Cover gap with ICC (A) insurance"}</div>
        </div>
        <div>
          <div style={{ fontSize: 11, opacity: 0.7 }}>NOTICE / SUIT DEADLINE</div>
          <div style={{ fontWeight: 600 }}>{est.noticeDeadline}</div>
          <div style={{ fontSize: 11, opacity: 0.8 }}>Suit bar: {est.suitDeadline}</div>
        </div>
      </div>
    </div>
  );
}
