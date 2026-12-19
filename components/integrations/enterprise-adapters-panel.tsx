"use client";

import { useState } from "react";
import { FileCode2, KeyRound, Radio, ShieldCheck, Truck } from "lucide-react";
import type { CredentialStatus, ExternalProvider } from "@/lib/external/vault";
import type { EdiTransactionSet } from "@/lib/external/edi-x12";

export function EnterpriseAdaptersPanel({
  initialCredentials,
  canAdmin,
}: {
  initialCredentials: CredentialStatus[];
  canAdmin: boolean;
}) {
  const [creds, setCreds] = useState<CredentialStatus[]>(initialCredentials);
  const [provider, setProvider] = useState<ExternalProvider>("FMCSA");
  const [apiKey, setApiKey] = useState("");
  const [mode, setMode] = useState<"LIVE" | "SANDBOX">("LIVE");
  const [busy, setBusy] = useState(false);
  const [output, setOutput] = useState<string | null>(null);

  // EDI playground state
  const [ediSet, setEdiSet] = useState<EdiTransactionSet>("204");
  const [ediRef, setEdiRef] = useState("LG-49259");
  const [ediRaw, setEdiRaw] = useState("");

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setOutput(null);
    try {
      const res = await fetch("/api/external/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey, mode }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Save failed.");
      setCreds(data.credentials);
      setApiKey("");
      setOutput(`Saved encrypted ${provider} key (${mode}).`);
    } catch (err) {
      setOutput(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  async function testAdapter(kind: "FMCSA" | "EASYPOST" | "TERMINAL_AFRICA" | "SAMSARA" | "MOTIVE") {
    setBusy(true);
    setOutput(null);
    try {
      let res: Response;
      if (kind === "FMCSA") {
        res = await fetch("/api/external/fmcsa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ dotNumber: "2247505" }),
        });
      } else if (kind === "EASYPOST" || kind === "TERMINAL_AFRICA") {
        res = await fetch("/api/external/carriers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: kind, originCity: "Lagos", destinationCity: "Abuja", weightKg: 15 }),
        });
      } else {
        res = await fetch("/api/external/eld/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: kind }),
        });
      }
      const data = await res.json();
      setOutput(JSON.stringify(data, null, 2));
    } catch (err) {
      setOutput(err instanceof Error ? err.message : "Test failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runEdi(action: "generate" | "parse") {
    setBusy(true);
    setOutput(null);
    try {
      const res = await fetch("/api/external/edi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: action === "generate" ? JSON.stringify({ mode: "generate", transactionSet: ediSet, shipmentRef: ediRef }) : JSON.stringify({ mode: "parse", rawX12: ediRaw }),
      });
      const data = await res.json();
      if (data.rawX12) setEdiRaw(data.rawX12);
      setOutput(JSON.stringify(data, null, 2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="panel" style={{ padding: 16, display: "grid", gap: 12 }}>
        <div style={{ fontWeight: 600, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <KeyRound size={15} /> Encrypted Workspace Credential Vault (Live APIs &amp; Sandbox Fallback)
        </div>
        {canAdmin && (
          <form onSubmit={saveKey} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
            <select className="input" value={provider} onChange={(e) => setProvider(e.target.value as ExternalProvider)}>
              {creds.map((c) => <option key={c.provider} value={c.provider}>{c.label}</option>)}
            </select>
            <input className="input" type="password" placeholder="API Key / WebKey / Token" value={apiKey} onChange={(e) => setApiKey(e.target.value)} required />
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value as "LIVE" | "SANDBOX")}>
              <option value="LIVE">LIVE</option>
              <option value="SANDBOX">SANDBOX</option>
            </select>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save Encrypted Key</button>
          </form>
        )}

        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Provider</th>
                <th>Category</th>
                <th>Source / Mode</th>
                <th>Key Hint</th>
                <th>Quick Test</th>
              </tr>
            </thead>
            <tbody>
              {creds.map((c) => (
                <tr key={c.provider}>
                  <td><strong>{c.label}</strong></td>
                  <td style={{ fontSize: 12 }}>{c.category}</td>
                  <td style={{ fontSize: 12 }}>{c.source} · {c.mode}</td>
                  <td className="font-mono" style={{ fontSize: 12 }}>{c.keyHint || "Sandbox fallback"}</td>
                  <td>
                    {(c.provider === "FMCSA" || c.provider === "EASYPOST" || c.provider === "TERMINAL_AFRICA" || c.provider === "SAMSARA" || c.provider === "MOTIVE") ? (
                      <button type="button" className="btn" disabled={busy} onClick={() => testAdapter(c.provider as "FMCSA")}>
                        {c.provider === "FMCSA" ? <ShieldCheck size={12} /> : c.provider === "SAMSARA" || c.provider === "MOTIVE" ? <Radio size={12} /> : <Truck size={12} />} Test
                      </button>
                    ) : (
                      <span style={{ fontSize: 11, opacity: 0.7 }}>Used in /billing &amp; /finance</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel" style={{ padding: 16, display: "grid", gap: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
          <FileCode2 size={15} /> ASC X12 EDI Engine (204 · 214 · 210 · 856 · 940 · 945)
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <select className="input" value={ediSet} onChange={(e) => setEdiSet(e.target.value as EdiTransactionSet)}>
            <option value="204">EDI 204 — Motor Carrier Load Tender</option>
            <option value="214">EDI 214 — Shipment Status</option>
            <option value="210">EDI 210 — Freight Invoice</option>
            <option value="856">EDI 856 — Advance Ship Notice (ASN / SSCC)</option>
            <option value="940">EDI 940 — Warehouse Shipping Order</option>
            <option value="945">EDI 945 — Warehouse Shipping Advice</option>
          </select>
          <input className="input" placeholder="Shipment Ref" value={ediRef} onChange={(e) => setEdiRef(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => runEdi("generate")}>Generate X12</button>
          <button type="button" className="btn" disabled={busy || !ediRaw.trim()} onClick={() => runEdi("parse")}>Parse Inbound X12</button>
        </div>
        <textarea
          className="input font-mono"
          rows={5}
          placeholder="Paste inbound ASC X12 payload (ISA*...~GS*...~ST*214*...) or click Generate X12 above"
          value={ediRaw}
          onChange={(e) => setEdiRaw(e.target.value)}
          style={{ fontSize: 11 }}
        />
      </div>

      {output && (
        <pre className="panel font-mono" style={{ padding: 12, fontSize: 11, overflowX: "auto", maxHeight: 280 }}>
          {output}
        </pre>
      )}
    </div>
  );
}
