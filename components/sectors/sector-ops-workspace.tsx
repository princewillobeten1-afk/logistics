"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Anchor,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  PackageCheck,
  Snowflake,
  Truck,
} from "lucide-react";
import type { ColdStorageLotRecord, TemperatureReadingRecord } from "@/lib/sectors/cold-chain";
import type { DrayageContainerRecord, LfdAlertAssessment } from "@/lib/sectors/drayage";
import type { FleetMaintenanceLogRecord, HosDispatchCheckResult } from "@/lib/sectors/fleet-compliance";
import type { CrossDockManifestRecord } from "@/lib/sectors/forwarding-consolidation";
import type { InboundAsnRecord } from "@/lib/sectors/inbound-rma";
import type { AddressValidationResult } from "@/lib/sectors/last-mile-intelligence";
import type { DeliveryRouteRecord } from "@/lib/sectors/last-mile-routes";
import type { LoadTenderRecord } from "@/lib/sectors/tendering";

type TabId = "tendering" | "drayage" | "asn" | "lastmile" | "coldchain" | "compliance";

interface Props {
  canOperate: boolean;
  primarySector: {
    key: string;
    label: string;
    primaryIdentifierLabel: string;
    benchmarkKpis: string[];
  };
  secondarySectors: string[];
  initialData: {
    tenders: LoadTenderRecord[];
    containers: Array<DrayageContainerRecord & { lfdAlert: LfdAlertAssessment }>;
    asns: InboundAsnRecord[];
    routes: DeliveryRouteRecord[];
    coldLots: Array<
      ColdStorageLotRecord & {
        accruedBilling: { daysHeld: number; palletDays: number; totalChargeMinor: number };
      }
    >;
    tempReadings: TemperatureReadingRecord[];
    fleetLogs: FleetMaintenanceLogRecord[];
    crossDockManifests: CrossDockManifestRecord[];
  };
}

const TABS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: "tendering", label: "Brokerage Tendering", icon: <ArrowRightLeft size={14} /> },
  { id: "drayage", label: "Drayage & LFD", icon: <Anchor size={14} /> },
  { id: "asn", label: "Inbound ASN & OS&D", icon: <PackageCheck size={14} /> },
  { id: "lastmile", label: "Last-Mile VRP & QA", icon: <MapPin size={14} /> },
  { id: "coldchain", label: "Cold Chain & IoT", icon: <Snowflake size={14} /> },
  { id: "compliance", label: "FTL HOS & LTL Dock", icon: <Truck size={14} /> },
];

export function SectorOpsWorkspace({
  canOperate,
  primarySector,
  secondarySectors,
  initialData,
}: Props) {
  const [tab, setTab] = useState<TabId>("tendering");
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [tenders, setTenders] = useState(initialData.tenders);
  const [containers, setContainers] = useState(initialData.containers);
  const [asns, setAsns] = useState(initialData.asns);
  const [routes, setRoutes] = useState(initialData.routes);
  const [coldLots, setColdLots] = useState(initialData.coldLots);
  const [tempReadings, setTempReadings] = useState(initialData.tempReadings);
  const [fleetLogs, setFleetLogs] = useState(initialData.fleetLogs);
  const [manifests, setManifests] = useState(initialData.crossDockManifests);

  // Form states
  const [tenderRef, setTenderRef] = useState("LG-50100");
  const [tenderMode, setTenderMode] = useState<"WATERFALL" | "BROADCAST">("WATERFALL");
  const [carrier1, setCarrier1] = useState("CHROB");
  const [carrier2, setCarrier2] = useState("RXO");
  const [tenderRate, setTenderRate] = useState("1850");

  const [contNum, setContNum] = useState("MSCU4829104");
  const [portTerm, setPortTerm] = useState("Port of Long Beach — Pier T");
  const [chassisPool, setChassisPool] = useState<"TRAC" | "DCLI" | "OWNED">("TRAC");
  const [lfdHours, setLfdHours] = useState("18");

  const [asnSupplier, setAsnSupplier] = useState("Apex Manufacturing Co.");
  const [asnSku, setAsnSku] = useState("SKU-401");
  const [asnQty, setAsnQty] = useState("100");

  const [addrLine, setAddrLine] = useState("742 Evergreen Terrace Avenue");
  const [addrCity, setAddrCity] = useState("Austin");
  const [addrState, setAddrState] = useState("TX");
  const [addrZip, setAddrZip] = useState("78701");
  const [addrResult, setAddrResult] = useState<AddressValidationResult | null>(null);

  const [routeDriver, setRouteDriver] = useState("Samuel Adeyemi");
  const [coldSku, setColdSku] = useState("VAC-FROZEN-01");
  const [coldLotNum, setColdLotNum] = useState("LOT-2026-A");
  const [coldZone, setColdZone] = useState<"FROZEN" | "CHILLED" | "AMBIENT">("FROZEN");
  const [sensorTemp, setSensorTemp] = useState("-18.4");

  const [hosDrive, setHosDrive] = useState("8");
  const [hosWindow, setHosWindow] = useState("10");
  const [hosTransit, setHosTransit] = useState("6");
  const [hosResult, setHosResult] = useState<HosDispatchCheckResult | null>(null);

  const [xdockTerm, setXdockTerm] = useState("MEM-HUB-01");
  const [xdockIn, setXdockIn] = useState("TRL-8841");
  const [xdockPros, setXdockPros] = useState("ODFL-441029182, XPO-991827364");

  async function refreshTab(target: TabId) {
    if (target === "tendering") {
      const r = await fetch("/api/sectors/tendering").then((x) => x.json());
      if (r.tenders) setTenders(r.tenders);
    } else if (target === "drayage") {
      const r = await fetch("/api/sectors/drayage").then((x) => x.json());
      if (r.containers) setContainers(r.containers);
    } else if (target === "asn") {
      const r = await fetch("/api/sectors/inbound-asn").then((x) => x.json());
      if (r.asns) setAsns(r.asns);
    } else if (target === "lastmile") {
      const r = await fetch("/api/sectors/routes").then((x) => x.json());
      if (r.routes) setRoutes(r.routes);
    } else if (target === "coldchain") {
      const r = await fetch("/api/sectors/cold-chain").then((x) => x.json());
      if (r.lots) setColdLots(r.lots);
      if (r.readings) setTempReadings(r.readings);
    } else if (target === "compliance") {
      const [fl, xd] = await Promise.all([
        fetch("/api/sectors/fleet-compliance").then((x) => x.json()),
        fetch("/api/sectors/forwarding").then((x) => x.json()),
      ]);
      if (fl.logs) setFleetLogs(fl.logs);
      if (xd.manifests) setManifests(xd.manifests);
    }
  }

  async function createTender(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const minor = Math.round((Number(tenderRate) || 1500) * 100);
      const res = await fetch("/api/sectors/tendering", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shipmentRef: tenderRef,
          mode: tenderMode,
          candidates: [
            { carrierCode: carrier1, carrierName: `${carrier1} Carrier`, offeredAmountMinor: minor },
            { carrierCode: carrier2, carrierName: `${carrier2} Carrier`, offeredAmountMinor: minor + 7500 },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create tender");
      setNotice({ tone: "ok", text: `Created ${tenderMode} tender cascade for ${tenderRef}.` });
      await refreshTab("tendering");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function respondTender(tenderId: string, action: "ACCEPT" | "DECLINE") {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/tendering", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenderId, action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Tender update failed");
      setNotice({
        tone: "ok",
        text:
          action === "ACCEPT"
            ? `Accepted! Generated Rate Confirmation ${data.updated?.rate_con_number ?? ""}.`
            : data.cascadedNext
              ? `Declined — automatically cascaded offer to ${data.cascadedNext.carrier_name}.`
              : "Tender declined.",
      });
      await refreshTab("tendering");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function registerContainer(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const lfdIso = new Date(Date.now() + (Number(lfdHours) || 18) * 3_600_000).toISOString();
      const res = await fetch("/api/sectors/drayage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          containerNumber: contNum,
          portTerminal: portTerm,
          chassisPool,
          lastFreeDayAt: lfdIso,
          demurrageDailyMinor: 17500,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to register container");
      setNotice({ tone: "ok", text: `Registered container ${contNum} with live LFD countdown.` });
      await refreshTab("drayage");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function createAsn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/inbound-asn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName: asnSupplier,
          lines: [{ sku: asnSku, expected_qty: Number(asnQty) || 100 }],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create ASN");
      setNotice({ tone: "ok", text: `Created Inbound ASN ${data.asn?.asn_number ?? ""}.` });
      await refreshTab("asn");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function verifyAddress(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/sectors/address-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address: addrLine,
          city: addrCity,
          state: addrState,
          postalCode: addrZip,
          country: "US",
        }),
      });
      const data = await res.json();
      if (data.validation) setAddrResult(data.validation);
    } finally {
      setBusy(false);
    }
  }

  async function buildSampleRoute(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driverName: routeDriver,
          stops: [
            { shipmentRef: "LG-LM-01", recipientName: "Alice M.", address: "120 Broad St", city: "Austin", latitude: 30.267, longitude: -97.743 },
            { shipmentRef: "LG-LM-02", recipientName: "Bola K.", address: "880 Congress Ave", city: "Austin", latitude: 30.271, longitude: -97.741 },
            { shipmentRef: "LG-LM-03", recipientName: "Carlos R.", address: "410 South Lamar", city: "Austin", latitude: 30.261, longitude: -97.756 },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to build route");
      setNotice({ tone: "ok", text: `Sequenced 3-stop VRP route ${data.route?.route_code ?? ""} for ${routeDriver}.` });
      await refreshTab("lastmile");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function createColdLot(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/cold-chain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: coldSku,
          lotNumber: coldLotNum,
          tempZone: coldZone,
          targetBinZone: coldZone,
          palletCount: 6,
          palletDayRateMinor: 425,
          expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create lot");
      setNotice({ tone: "ok", text: `Admitted FEFO lot ${data.lot?.lpn_code ?? ""} in ${coldZone} zone.` });
      await refreshTab("coldchain");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function logTempReading() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/cold-chain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "READING",
          sensorId: "IOT-FREEZER-04",
          tempZone: coldZone,
          temperatureC: Number(sensorTemp),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to log sensor reading");
      setNotice({
        tone: data.excursion ? "err" : "ok",
        text: data.thresholdNote ?? "Temperature logged.",
      });
      await refreshTab("coldchain");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  async function runHosCheck(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/sectors/fleet-compliance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "HOS_CHECK",
          hosInput: {
            driveRemainingHours: Number(hosDrive),
            windowRemainingHours: Number(hosWindow),
            estimatedTransitHours: Number(hosTransit),
          },
        }),
      });
      const data = await res.json();
      if (data.check) setHosResult(data.check);
    } finally {
      setBusy(false);
    }
  }

  async function createManifest(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors/forwarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terminalCode: xdockTerm,
          inboundTrailer: xdockIn,
          proNumbers: xdockPros.split(",").map((s) => s.trim()).filter(Boolean),
          totalPallets: 18,
          totalWeightKg: 6400,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create manifest");
      setNotice({ tone: "ok", text: `Created LTL Cross-Dock Manifest ${data.manifest?.manifest_number ?? ""}.` });
      await refreshTab("compliance");
    } catch (err) {
      setNotice({ tone: "err", text: err instanceof Error ? err.message : "Error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: "1.25rem" }}>
      <div className="page-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "0.75rem" }}>
        <div>
          <h1>Sector Operations</h1>
          <p className="lead">
            Active sector: <strong>{primarySector.label}</strong> · Primary ID:{" "}
            <code>{primarySector.primaryIdentifierLabel}</code>
            {secondarySectors.length > 0 ? ` · Hybrid: ${secondarySectors.join(", ")}` : ""}
          </p>
        </div>
        <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
          <Link href="/settings" className="btn btn-ghost btn-sm">
            Change Sector
          </Link>
          <a href="/api/mcp" target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
            MCP Endpoint (12 tools)
          </a>
        </div>
      </div>

      {/* Segmented Pill Tab Bar */}
      <nav className="settings-subnav" aria-label="Sector Operations modules">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`settings-subnav-tab${tab === t.id ? " is-active" : ""}`}
            onClick={() => {
              setTab(t.id);
              setNotice(null);
            }}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {notice ? (
        <div className={`alert ${notice.tone === "ok" ? "alert-ok" : "alert-err"}`}>
          {notice.text}
        </div>
      ) : null}

      {/* TAB 1: Brokerage Waterfall Tendering */}
      {tab === "tendering" ? (
        <div className="grid-2">
          <form onSubmit={createTender} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Launch Carrier Load Tender</h2>
            <label className="field">
              <span>Shipment Ref</span>
              <input value={tenderRef} onChange={(e) => setTenderRef(e.target.value)} required />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>Mode</span>
                <select value={tenderMode} onChange={(e) => setTenderMode(e.target.value as "WATERFALL" | "BROADCAST")}>
                  <option value="WATERFALL">Waterfall Cascade</option>
                  <option value="BROADCAST">Broadcast</option>
                </select>
              </label>
              <label className="field">
                <span>Offer Rate (USD)</span>
                <input type="number" value={tenderRate} onChange={(e) => setTenderRate(e.target.value)} />
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>Primary Carrier</span>
                <input value={carrier1} onChange={(e) => setCarrier1(e.target.value)} />
              </label>
              <label className="field">
                <span>Backup Carrier</span>
                <input value={carrier2} onChange={(e) => setCarrier2(e.target.value)} />
              </label>
            </div>
            <button type="submit" disabled={!canOperate || busy} className="btn btn-primary">
              Launch Tender Cascade
            </button>
          </form>

          <div className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Active Tenders ({tenders.length})</h2>
            {tenders.length === 0 ? (
              <p className="muted">No tenders yet. Launch a waterfall or broadcast tender to test auto-cascade and Rate Confirmation generation.</p>
            ) : (
              tenders.slice(0, 8).map((t) => (
                <div key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0.625rem 0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", gap: "0.5rem" }}>
                  <div>
                    <strong>{t.shipment_ref}</strong> · #{t.rank_order} {t.carrier_name}
                    <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                      {t.tender_mode} · ${(t.offered_amount_minor / 100).toFixed(2)} {t.currency}
                      {t.rate_con_number ? ` · ${t.rate_con_number}` : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "0.35rem", alignItems: "center" }}>
                    <span className={`badge ${t.status === "ACCEPTED" ? "ok" : t.status === "DECLINED" ? "bad" : "info"}`}>
                      {t.status}
                    </span>
                    {t.status === "OFFERED" && canOperate ? (
                      <>
                        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => respondTender(t.id, "ACCEPT")}>Accept</button>
                        <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => respondTender(t.id, "DECLINE")}>Decline</button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 2: Drayage & LFD */}
      {tab === "drayage" ? (
        <div className="grid-2">
          <form onSubmit={registerContainer} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Register Port / Rail Container</h2>
            <label className="field">
              <span>ISO Container #</span>
              <input value={contNum} onChange={(e) => setContNum(e.target.value)} required />
            </label>
            <label className="field">
              <span>Port Terminal / Rail Ramp</span>
              <input value={portTerm} onChange={(e) => setPortTerm(e.target.value)} required />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>Chassis Pool</span>
                <select value={chassisPool} onChange={(e) => setChassisPool(e.target.value as "TRAC" | "DCLI" | "OWNED")}>
                  <option value="TRAC">TRAC Intermodal</option>
                  <option value="DCLI">DCLI Pool</option>
                  <option value="OWNED">Owned Chassis</option>
                </select>
              </label>
              <label className="field">
                <span>Hours Until LFD</span>
                <input type="number" value={lfdHours} onChange={(e) => setLfdHours(e.target.value)} />
              </label>
            </div>
            <button type="submit" disabled={!canOperate || busy} className="btn btn-primary">
              Track Container &amp; LFD Clock
            </button>
          </form>

          <div className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Active Containers ({containers.length})</h2>
            {containers.length === 0 ? (
              <p className="muted">No containers tracked yet. Register one to monitor Last Free Day countdowns and demurrage exposure.</p>
            ) : (
              containers.slice(0, 8).map((c) => (
                <div key={c.id} style={{ padding: "0.625rem 0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                  <div>
                    <strong>{c.container_number}</strong> ({c.container_size}) · {c.chassis_pool}
                    <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                      {c.port_terminal} · {c.lfdAlert.recommendedAction}
                    </div>
                  </div>
                  <span className={`badge ${c.lfdAlert.severity === "DEMURRAGE_ACCRUING" ? "bad" : c.lfdAlert.severity === "WARNING_24H" ? "warn" : "ok"}`}>
                    {c.lfdAlert.severity === "OK" ? c.status : `${c.lfdAlert.hoursUntilLfd}h LFD`}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 3: Inbound ASN & OS&D */}
      {tab === "asn" ? (
        <div className="grid-2">
          <form onSubmit={createAsn} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Schedule Inbound ASN / WRO (EDI 943)</h2>
            <label className="field">
              <span>Supplier / Merchant</span>
              <input value={asnSupplier} onChange={(e) => setAsnSupplier(e.target.value)} required />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>SKU</span>
                <input value={asnSku} onChange={(e) => setAsnSku(e.target.value)} required />
              </label>
              <label className="field">
                <span>Expected Units</span>
                <input type="number" value={asnQty} onChange={(e) => setAsnQty(e.target.value)} required />
              </label>
            </div>
            <button type="submit" disabled={!canOperate || busy} className="btn btn-primary">
              Create Inbound ASN
            </button>
          </form>

          <div className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Inbound ASNs ({asns.length})</h2>
            {asns.length === 0 ? (
              <p className="muted">No inbound ASNs yet.</p>
            ) : (
              asns.slice(0, 8).map((a) => (
                <div key={a.id} style={{ padding: "0.625rem 0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <strong>{a.asn_number}</strong> · {a.supplier_name}
                    <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                      {a.osd_notes ?? `${Array.isArray(a.lines) ? a.lines.length : 0} SKU line(s)`}
                    </div>
                  </div>
                  <span className={`badge ${a.status === "OSD_QUARANTINE" ? "bad" : a.status === "RECEIVED" ? "ok" : "info"}`}>
                    {a.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 4: Last-Mile VRP & Address Validator */}
      {tab === "lastmile" ? (
        <div className="grid-2">
          <form onSubmit={verifyAddress} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Pre-Dispatch Address Validator</h2>
            <label className="field">
              <span>Street Address</span>
              <input value={addrLine} onChange={(e) => setAddrLine(e.target.value)} required />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 70px 100px", gap: "0.5rem" }}>
              <label className="field">
                <span>City</span>
                <input value={addrCity} onChange={(e) => setAddrCity(e.target.value)} />
              </label>
              <label className="field">
                <span>State</span>
                <input value={addrState} onChange={(e) => setAddrState(e.target.value)} />
              </label>
              <label className="field">
                <span>ZIP</span>
                <input value={addrZip} onChange={(e) => setAddrZip(e.target.value)} />
              </label>
            </div>
            <button type="submit" disabled={busy} className="btn btn-primary">
              Validate &amp; Normalize Address
            </button>
            {addrResult ? (
              <div style={{ padding: "0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", fontSize: "0.8125rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <strong>Score: {addrResult.deliverabilityScore}/100</strong>
                  <span className={`badge ${addrResult.valid ? "ok" : "bad"}`}>{addrResult.valid ? "DELIVERABLE" : "FIX REQUIRED"}</span>
                </div>
                <div style={{ marginTop: "0.35rem", color: "var(--ink-muted)" }}>
                  Normalized: {addrResult.normalized.address}, {addrResult.normalized.city}, {addrResult.normalized.state} {addrResult.normalized.postalCode}
                </div>
                {addrResult.issues.map((i) => (
                  <div key={i} style={{ color: "var(--bad)", marginTop: "0.25rem" }}>• {i}</div>
                ))}
              </div>
            ) : null}
          </form>

          <div className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Multi-Stop VRP Routes ({routes.length})</h2>
            <form onSubmit={buildSampleRoute} style={{ display: "flex", gap: "0.5rem" }}>
              <input value={routeDriver} onChange={(e) => setRouteDriver(e.target.value)} placeholder="Driver name" style={{ flex: 1 }} />
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary btn-sm">
                Build 3-Stop VRP Route
              </button>
            </form>
            {routes.slice(0, 6).map((r) => (
              <div key={r.id} style={{ padding: "0.625rem 0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong>{r.route_code}</strong> · {r.driver_name}
                  <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                    {r.completed_stops}/{r.total_stops} stops · {r.planned_date}
                  </div>
                </div>
                <span className={`badge ${r.status === "COMPLETED" ? "ok" : "info"}`}>{r.status}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 5: Cold Chain & IoT */}
      {tab === "coldchain" ? (
        <div className="grid-2">
          <form onSubmit={createColdLot} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>Cold Chain FEFO Lot &amp; IoT Sensor</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>SKU</span>
                <input value={coldSku} onChange={(e) => setColdSku(e.target.value)} />
              </label>
              <label className="field">
                <span>Lot #</span>
                <input value={coldLotNum} onChange={(e) => setColdLotNum(e.target.value)} />
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>Temp Zone</span>
                <select value={coldZone} onChange={(e) => setColdZone(e.target.value as "FROZEN" | "CHILLED" | "AMBIENT")}>
                  <option value="FROZEN">FROZEN (-25°C to -15°C)</option>
                  <option value="CHILLED">CHILLED (0°C to 5°C)</option>
                  <option value="AMBIENT">AMBIENT (15°C to 25°C)</option>
                </select>
              </label>
              <label className="field">
                <span>Test Sensor (°C)</span>
                <input type="number" step="0.1" value={sensorTemp} onChange={(e) => setSensorTemp(e.target.value)} />
              </label>
            </div>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary">Admit FEFO Lot</button>
              <button type="button" disabled={!canOperate || busy} className="btn btn-ghost" onClick={logTempReading}>Log IoT Reading</button>
            </div>
          </form>

          <div className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>FEFO Lots ({coldLots.length}) &amp; Readings ({tempReadings.length})</h2>
            {coldLots.slice(0, 5).map((l) => (
              <div key={l.id} style={{ padding: "0.625rem 0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <strong>{l.lpn_code}</strong> · {l.sku} ({l.temp_zone})
                  <div style={{ fontSize: "0.75rem", color: "var(--ink-muted)" }}>
                    {l.accruedBilling.palletDays} pallet-days · ${(l.accruedBilling.totalChargeMinor / 100).toFixed(2)} accrued
                  </div>
                </div>
                <span className="badge info">{l.status}</span>
              </div>
            ))}
            {tempReadings.slice(0, 3).map((tr) => (
              <div key={tr.id} style={{ fontSize: "0.75rem", display: "flex", justifyContent: "space-between", color: tr.excursion ? "var(--bad)" : "var(--ink-muted)" }}>
                <span>{tr.sensor_id} ({tr.temp_zone}): {tr.temperature_c}°C</span>
                <strong>{tr.excursion ? "EXCURSION" : "OK"}</strong>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 6: FTL HOS/DVIR & LTL Cross-Dock */}
      {tab === "compliance" ? (
        <div className="grid-2">
          <form onSubmit={runHosCheck} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>FMCSA HOS Dispatch Pre-Check</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>11h Drive Left</span>
                <input type="number" step="0.5" value={hosDrive} onChange={(e) => setHosDrive(e.target.value)} />
              </label>
              <label className="field">
                <span>14h Window Left</span>
                <input type="number" step="0.5" value={hosWindow} onChange={(e) => setHosWindow(e.target.value)} />
              </label>
              <label className="field">
                <span>Leg Hours</span>
                <input type="number" step="0.5" value={hosTransit} onChange={(e) => setHosTransit(e.target.value)} />
              </label>
            </div>
            <button type="submit" disabled={busy} className="btn btn-primary">
              <ClipboardCheck size={14} /> Check Dispatch Eligibility
            </button>
            {hosResult ? (
              <div style={{ padding: "0.75rem", border: "1px solid var(--rule)", borderRadius: "var(--radius-sm)", fontSize: "0.8125rem" }}>
                <span className={`badge ${hosResult.eligible ? "ok" : "bad"}`}>
                  {hosResult.eligible ? "ELIGIBLE FOR DISPATCH" : "DISPATCH BLOCKED"}
                </span>
                {hosResult.blockingReasons.map((r) => (
                  <div key={r} style={{ color: "var(--bad)", marginTop: "0.3rem" }}>• {r}</div>
                ))}
              </div>
            ) : null}
          </form>

          <form onSubmit={createManifest} className="panel" style={{ display: "grid", gap: "0.75rem" }}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>LTL Cross-Dock Manifests ({manifests.length})</h2>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
              <label className="field">
                <span>Terminal Code</span>
                <input value={xdockTerm} onChange={(e) => setXdockTerm(e.target.value)} />
              </label>
              <label className="field">
                <span>Inbound Trailer</span>
                <input value={xdockIn} onChange={(e) => setXdockIn(e.target.value)} />
              </label>
            </div>
            <label className="field">
              <span>PRO Numbers (comma-separated)</span>
              <input value={xdockPros} onChange={(e) => setXdockPros(e.target.value)} />
            </label>
            <button type="submit" disabled={!canOperate || busy} className="btn btn-primary">
              Create Cross-Dock Manifest
            </button>
            {manifests.slice(0, 4).map((m) => (
              <div key={m.id} style={{ fontSize: "0.8125rem", display: "flex", justifyContent: "space-between", paddingTop: "0.25rem", borderTop: "1px solid var(--rule)" }}>
                <span><strong>{m.manifest_number}</strong> ({m.terminal_code}) · {m.inbound_trailer}</span>
                <span className="badge info"><CheckCircle2 size={11} /> {m.status}</span>
              </div>
            ))}
          </form>
        </div>
      ) : null}
    </div>
  );
}
