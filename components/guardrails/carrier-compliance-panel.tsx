"use client";

import { useState } from "react";
import { Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import type { CarrierComplianceRecord } from "@/lib/guardrails/fraud";

export function CarrierCompliancePanel({
  initialCarriers,
  canEdit,
}: {
  initialCarriers: CarrierComplianceRecord[];
  canEdit: boolean;
}) {
  const [carriers, setCarriers] = useState<CarrierComplianceRecord[]>(initialCarriers);
  const [selectedId, setSelectedId] = useState(initialCarriers[0]?.id || "");
  const [mcNumber, setMcNumber] = useState("");
  const [dotNumber, setDotNumber] = useState("");
  const [authorityType, setAuthorityType] = useState("MOTOR_CARRIER");
  const [authorityStatus, setAuthorityStatus] = useState("VERIFIED");
  const [coiExpiresAt, setCoiExpiresAt] = useState("");
  const [verifiedDomain, setVerifiedDomain] = useState("");
  const [bankLast4, setBankLast4] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/guardrails/carrier-compliance", { cache: "no-store" });
    const data = await res.json();
    if (data.ok) setCarriers(data.carriers);
  }

  async function verifyFmcsa() {
    if (!selectedId || !dotNumber.trim()) {
      setNotice("Enter a numeric USDOT number to verify via FMCSA.");
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/external/fmcsa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ carrierId: selectedId, dotNumber: dotNumber.trim() }),
      });
      const data = await res.json();
      if (data.ok) {
        setNotice(`FMCSA (${data.result.mode}): ${data.result.rawSummary}`);
        await refresh();
      } else {
        setNotice(data.error || "FMCSA lookup failed.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/guardrails/carrier-compliance", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrierId: selectedId,
          mcNumber: mcNumber || undefined,
          authorityType,
          authorityStatus,
          coiExpiresAt: coiExpiresAt ? new Date(coiExpiresAt).toISOString() : undefined,
          verifiedEmailDomain: verifiedDomain || undefined,
          bankAccountLast4: bankLast4 || undefined,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setNotice(
          data.bankLocked
            ? `Saved. Risk score: ${data.assessment.riskScore}/100. 72-hour payout lock applied because bank account changed.`
            : `Saved. Updated risk score: ${data.assessment.riskScore}/100.`,
        );
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {notice && <div style={{ fontSize: 12, color: "var(--ok, #10b981)" }}>{notice}</div>}
      {canEdit && carriers.length > 0 && (
        <form onSubmit={handleSave} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 8 }}>
          <select className="input" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            {carriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input className="input" placeholder="MC / Reg #" value={mcNumber} onChange={(e) => setMcNumber(e.target.value)} />
          <input className="input" placeholder="USDOT #" value={dotNumber} onChange={(e) => setDotNumber(e.target.value)} />
          <select className="input" value={authorityType} onChange={(e) => setAuthorityType(e.target.value)}>
            <option value="MOTOR_CARRIER">Motor Carrier</option>
            <option value="COURIER">Courier</option>
            <option value="FREIGHT_FORWARDER">Forwarder</option>
            <option value="BROKER">Broker (High Risk)</option>
          </select>
          <select className="input" value={authorityStatus} onChange={(e) => setAuthorityStatus(e.target.value)}>
            <option value="VERIFIED">Verified</option>
            <option value="UNVERIFIED">Unverified</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="REVOKED">Revoked</option>
          </select>
          <input className="input" type="date" title="COI Expiry" value={coiExpiresAt} onChange={(e) => setCoiExpiresAt(e.target.value)} />
          <input className="input" placeholder="Verified domain" value={verifiedDomain} onChange={(e) => setVerifiedDomain(e.target.value)} />
          <input className="input" maxLength={4} placeholder="Bank last 4" value={bankLast4} onChange={(e) => setBankLast4(e.target.value)} />
          <button type="submit" className="btn btn-primary" disabled={busy}>Update KYC</button>
          <button type="button" className="btn" disabled={busy} onClick={verifyFmcsa}>Verify via FMCSA</button>
        </form>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="table">
          <thead>
            <tr>
              <th>Carrier</th>
              <th>Authority</th>
              <th>COI Expiry</th>
              <th>Domain</th>
              <th>Bank</th>
              <th>Risk</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody>
            {carriers.map((c) => {
              const locked = c.bank_change_locked_until && new Date(c.bank_change_locked_until).getTime() > Date.now();
              const color = c.risk_score >= 60 ? "#ef4444" : c.risk_score >= 25 ? "#f59e0b" : "#10b981";
              return (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.authority_type} · <strong>{c.authority_status}</strong></td>
                  <td>{c.coi_expires_at ? new Date(c.coi_expires_at).toLocaleDateString() : "Missing"}</td>
                  <td className="font-mono">{c.verified_email_domain || "—"}</td>
                  <td>
                    {c.bank_account_last4 ? `•••• ${c.bank_account_last4}` : "—"}
                    {locked && <Lock size={12} style={{ color: "#ef4444", marginLeft: 4 }} />}
                  </td>
                  <td style={{ color, fontWeight: 700, display: "flex", alignItems: "center", gap: 4 }}>
                    {c.risk_score >= 60 ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />}
                    {c.risk_score}/100
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {c.fraud_flags.length === 0 ? "Clear" : c.fraud_flags.map((f) => f.code).join(", ")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
