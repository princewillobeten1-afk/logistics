"use client";

import { useState } from "react";
import { Scale } from "lucide-react";
import { estimateCargoLiabilityCap, type LiabilityRegime } from "@/lib/claims/liability";

export function LiabilityCalculator() {
  const [regime, setRegime] = useState<LiabilityRegime>("COGSA");
  const [weightKg, setWeightKg] = useState("500");
  const [packages, setPackages] = useState("1");
  const [claimedUsd, setClaimedUsd] = useState("");

  const claimedVal = Number(claimedUsd) || 0;
  const est = estimateCargoLiabilityCap({
    regime,
    weightKg: Number(weightKg) || 0,
    packages: Number(packages) || 1,
    claimedUsd: claimedVal,
  });

  return (
    <div className="sec-card" style={{ marginBottom: 16 }}>
      <div className="sec-card-head">
        <div className="sec-card-title-row">
          <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Scale size={15} /> Statutory Cargo Liability Cap Estimator
          </h2>
        </div>
        <p>Estimate treaty or statutory carrier caps and filing deadlines before submitting a claim.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <label className="sec-field">
          <span>Liability Regime</span>
          <select value={regime} onChange={(e) => setRegime(e.target.value as LiabilityRegime)}>
            <option value="COGSA">U.S. COGSA (Ocean — $500/pkg)</option>
            <option value="HAGUE_VISBY">Hague-Visby (Intl Ocean — SDR)</option>
            <option value="MONTREAL_MC99">Montreal MC99 (Air — 26 SDR/kg)</option>
            <option value="CMR">CMR (Intl Road — 8.33 SDR/kg)</option>
            <option value="CARMACK_LTL">Carmack LTL ($0.50/lb)</option>
            <option value="CARMACK_FTL">Carmack FTL ($100k/load)</option>
          </select>
        </label>
        <label className="sec-field">
          <span>Gross Weight (kg)</span>
          <input type="number" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} placeholder="e.g. 500" />
        </label>
        <label className="sec-field">
          <span>BOL Package Count</span>
          <input type="number" min={1} value={packages} onChange={(e) => setPackages(e.target.value)} placeholder="e.g. 1" />
        </label>
        <label className="sec-field">
          <span>Claimed Value (USD)</span>
          <input type="number" value={claimedUsd} onChange={(e) => setClaimedUsd(e.target.value)} placeholder="Enter claim value" />
        </label>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12, fontSize: 13, padding: 12, borderRadius: 10, background: "var(--surface-alt)", border: "1px solid var(--rule)" }}>
        <div>
          <div style={{ fontSize: 11, color: "var(--ink-muted)", fontWeight: 600 }}>STATUTORY MAX CAP</div>
          <strong style={{ fontSize: 18 }}>${est.statutoryCapUsd.toLocaleString()}</strong>
          <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{est.capFormula}</div>
        </div>
        <div>
          <div style={{ fontSize: 11, color: "var(--ink-muted)", fontWeight: 600 }}>UNINSURED SHORTFALL</div>
          <strong style={{ fontSize: 18, color: claimedVal > 0 && est.shortfallUsd > 0 ? "var(--bad)" : "var(--ok)" }}>
            {claimedVal > 0 ? `$${est.shortfallUsd.toLocaleString()}` : "$0"}
          </strong>
          <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
            {claimedVal > 0
              ? est.unbreakable
                ? "Unbreakable treaty cap"
                : "Cover gap with ICC (A) insurance"
              : "Enter a claimed value to check shortfall"}
          </div>
        </div>
        <div>
          <div style={{ fontSize: 11, color: "var(--ink-muted)", fontWeight: 600 }}>NOTICE / SUIT DEADLINE</div>
          <div style={{ fontWeight: 600 }}>{est.noticeDeadline}</div>
          <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>Suit bar: {est.suitDeadline}</div>
        </div>
      </div>
    </div>
  );
}
