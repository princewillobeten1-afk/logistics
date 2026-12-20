"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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
import type { SectorModuleTab, SectorNavItem } from "@/lib/business-config/types";
import type { ColdStorageLotRecord, TemperatureReadingRecord } from "@/lib/sectors/cold-chain";
import type { DrayageContainerRecord, LfdAlertAssessment } from "@/lib/sectors/drayage";
import type { FleetMaintenanceLogRecord, HosDispatchCheckResult } from "@/lib/sectors/fleet-compliance";
import type { CrossDockManifestRecord } from "@/lib/sectors/forwarding-consolidation";
import type { InboundAsnRecord } from "@/lib/sectors/inbound-rma";
import type { AddressValidationResult } from "@/lib/sectors/last-mile-intelligence";
import type { DeliveryRouteRecord } from "@/lib/sectors/last-mile-routes";
import type { LoadTenderRecord } from "@/lib/sectors/tendering";

type TabId = SectorModuleTab;

interface Props {
  canOperate: boolean;
  allowedModules: SectorNavItem[];
  initialTab: TabId;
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
  allowedModules,
  initialTab,
  primarySector,
  secondarySectors,
  initialData,
}: Props) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const visibleTabs = TABS.filter((t) => allowedModules.some((m) => m.tab === t.id));
  const singleModule = allowedModules.length === 1 ? allowedModules[0] : null;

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
    <div className="sec-workspace">
      <div className="sec-header">
        <div className="sec-header-main">
          <h1>{singleModule ? singleModule.label : "Sector Operations"}</h1>
          <div className="sec-meta-pills">
            <span className="sec-meta-pill">
              <span className="sec-meta-label">Sector</span>
              <strong>{primarySector.label}</strong>
            </span>
            <span className="sec-meta-pill">
              <span className="sec-meta-label">Primary ID</span>
              <code>{primarySector.primaryIdentifierLabel}</code>
            </span>
            {secondarySectors.length > 0 ? (
              <span className="sec-meta-pill">
                <span className="sec-meta-label">Hybrid</span>
                <strong>{secondarySectors.join(", ")}</strong>
              </span>
            ) : null}
          </div>
        </div>
        <div className="sec-header-actions">
          <Link href="/settings" className="btn btn-ghost btn-sm">
            Manage Sectors
          </Link>
          <a href="/api/mcp" target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
            MCP Endpoint (15 tools)
          </a>
        </div>
      </div>

      {/* Show segmented pill tab bar ONLY when the workspace operates 2+ hybrid sector modules */}
      {visibleTabs.length > 1 ? (
        <nav className="sec-tab-nav" aria-label="Workspace sector modules">
          <div className="ui-tab-strip" style={{ display: "inline-flex", maxWidth: "100%", overflowX: "auto" }}>
            {visibleTabs.map((t) => {
              const mod = allowedModules.find((m) => m.tab === t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  className="ui-tab-btn"
                  data-active={tab === t.id}
                  onClick={() => {
                    setTab(t.id);
                    setNotice(null);
                  }}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    whiteSpace: "nowrap",
                  }}
                >
                  {t.icon}
                  <span>{mod?.label ?? t.label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      {notice ? (
        <div className={`alert ${notice.tone === "ok" ? "alert-ok" : "alert-err"}`}>
          {notice.text}
        </div>
      ) : null}

      {/* TAB 1: Brokerage Waterfall Tendering */}
      {tab === "tendering" ? (
        <div className="sec-grid-2">
          <form onSubmit={createTender} className="sec-card">
            <div className="sec-card-head">
              <h2>Launch Carrier Load Tender</h2>
              <p>Cascade offers sequentially across ranked carriers or broadcast simultaneously.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Shipment Reference</span>
                <input value={tenderRef} onChange={(e) => setTenderRef(e.target.value)} required />
              </label>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Tender Mode</span>
                  <select value={tenderMode} onChange={(e) => setTenderMode(e.target.value as "WATERFALL" | "BROADCAST")}>
                    <option value="WATERFALL">Waterfall Cascade</option>
                    <option value="BROADCAST">Broadcast</option>
                  </select>
                </label>
                <label className="sec-field">
                  <span>Offer Rate (USD)</span>
                  <input type="number" value={tenderRate} onChange={(e) => setTenderRate(e.target.value)} />
                </label>
              </div>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Primary Carrier</span>
                  <input value={carrier1} onChange={(e) => setCarrier1(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>Backup Carrier</span>
                  <input value={carrier2} onChange={(e) => setCarrier2(e.target.value)} />
                </label>
              </div>
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary sec-submit">
                Launch Tender Cascade
              </button>
            </div>
          </form>

          <div className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>Active Tenders</h2>
                <span className="badge info">{tenders.length}</span>
              </div>
              <p>Accept to generate a Rate Confirmation or decline to auto-cascade to backup.</p>
            </div>
            {tenders.length === 0 ? (
              <div className="sec-empty">
                <ArrowRightLeft size={20} strokeWidth={1.6} aria-hidden="true" />
                <strong>No active tenders yet</strong>
                <p>Launch a waterfall or broadcast tender to test auto-cascade and Rate Confirmation generation.</p>
              </div>
            ) : (
              <div className="sec-list">
                {tenders.slice(0, 8).map((t) => (
                  <div key={t.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{t.shipment_ref} · #{t.rank_order} {t.carrier_name}</strong>
                      <span>
                        {t.tender_mode} · ${(t.offered_amount_minor / 100).toFixed(2)} {t.currency}
                        {t.rate_con_number ? ` · ${t.rate_con_number}` : ""}
                      </span>
                    </div>
                    <div className="sec-item-actions">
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
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 2: Drayage & LFD */}
      {tab === "drayage" ? (
        <div className="sec-grid-2">
          <form onSubmit={registerContainer} className="sec-card">
            <div className="sec-card-head">
              <h2>Register Port / Rail Container</h2>
              <p>Track ISO containers, chassis pool assignments, and Last Free Day (LFD) clocks.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>ISO Container #</span>
                <input value={contNum} onChange={(e) => setContNum(e.target.value)} required />
              </label>
              <label className="sec-field">
                <span>Port Terminal / Rail Ramp</span>
                <input value={portTerm} onChange={(e) => setPortTerm(e.target.value)} required />
              </label>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Chassis Pool</span>
                  <select value={chassisPool} onChange={(e) => setChassisPool(e.target.value as "TRAC" | "DCLI" | "OWNED")}>
                    <option value="TRAC">TRAC Intermodal</option>
                    <option value="DCLI">DCLI Pool</option>
                    <option value="OWNED">Owned Chassis</option>
                  </select>
                </label>
                <label className="sec-field">
                  <span>Hours Until LFD</span>
                  <input type="number" value={lfdHours} onChange={(e) => setLfdHours(e.target.value)} />
                </label>
              </div>
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary sec-submit">
                Track Container &amp; LFD Clock
              </button>
            </div>
          </form>

          <div className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>Active Containers</h2>
                <span className="badge info">{containers.length}</span>
              </div>
              <p>Live LFD countdowns and demurrage exposure alerts across marine &amp; rail ramps.</p>
            </div>
            {containers.length === 0 ? (
              <div className="sec-empty">
                <Anchor size={20} strokeWidth={1.6} aria-hidden="true" />
                <strong>No containers tracked yet</strong>
                <p>Register a container to monitor Last Free Day countdowns and prevent demurrage fees.</p>
              </div>
            ) : (
              <div className="sec-list">
                {containers.slice(0, 8).map((c) => (
                  <div key={c.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{c.container_number} ({c.container_size}) · {c.chassis_pool}</strong>
                      <span>{c.port_terminal} · {c.lfdAlert.recommendedAction}</span>
                    </div>
                    <span className={`badge ${c.lfdAlert.severity === "DEMURRAGE_ACCRUING" ? "bad" : c.lfdAlert.severity === "WARNING_24H" ? "warn" : "ok"}`}>
                      {c.lfdAlert.severity === "OK" ? c.status : `${c.lfdAlert.hoursUntilLfd}h LFD`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 3: Inbound ASN & OS&D */}
      {tab === "asn" ? (
        <div className="sec-grid-2">
          <form onSubmit={createAsn} className="sec-card">
            <div className="sec-card-head">
              <h2>Schedule Inbound ASN / WRO</h2>
              <p>Pre-advise incoming supplier inventory (EDI 943) with OS&amp;D quarantine rules.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Supplier / Merchant</span>
                <input value={asnSupplier} onChange={(e) => setAsnSupplier(e.target.value)} required />
              </label>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>SKU</span>
                  <input value={asnSku} onChange={(e) => setAsnSku(e.target.value)} required />
                </label>
                <label className="sec-field">
                  <span>Expected Units</span>
                  <input type="number" value={asnQty} onChange={(e) => setAsnQty(e.target.value)} required />
                </label>
              </div>
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary sec-submit">
                Create Inbound ASN
              </button>
            </div>
          </form>

          <div className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>Inbound ASNs</h2>
                <span className="badge info">{asns.length}</span>
              </div>
              <p>Track expected supplier receipts and over/short/damaged (OS&amp;D) holds.</p>
            </div>
            {asns.length === 0 ? (
              <div className="sec-empty">
                <PackageCheck size={20} strokeWidth={1.6} aria-hidden="true" />
                <strong>No inbound ASNs scheduled</strong>
                <p>Create an ASN / Warehouse Receiving Order to track inbound dock receipts.</p>
              </div>
            ) : (
              <div className="sec-list">
                {asns.slice(0, 8).map((a) => (
                  <div key={a.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{a.asn_number} · {a.supplier_name}</strong>
                      <span>{a.osd_notes ?? `${Array.isArray(a.lines) ? a.lines.length : 0} SKU line(s)`}</span>
                    </div>
                    <span className={`badge ${a.status === "OSD_QUARANTINE" ? "bad" : a.status === "RECEIVED" ? "ok" : "info"}`}>
                      {a.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 4: Last-Mile VRP & Address Validator */}
      {tab === "lastmile" ? (
        <div className="sec-grid-2">
          <form onSubmit={verifyAddress} className="sec-card">
            <div className="sec-card-head">
              <h2>Pre-Dispatch Address Validator</h2>
              <p>Catch PO Boxes, missing apartment numbers, and invalid ZIPs before printing labels.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Street Address</span>
                <input value={addrLine} onChange={(e) => setAddrLine(e.target.value)} required />
              </label>
              <div className="sec-row-3">
                <label className="sec-field">
                  <span>City</span>
                  <input value={addrCity} onChange={(e) => setAddrCity(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>State</span>
                  <input value={addrState} onChange={(e) => setAddrState(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>ZIP</span>
                  <input value={addrZip} onChange={(e) => setAddrZip(e.target.value)} />
                </label>
              </div>
              <button type="submit" disabled={busy} className="btn btn-primary sec-submit">
                Validate &amp; Normalize Address
              </button>
              {addrResult ? (
                <div className="sec-result-box">
                  <div className="sec-card-title-row">
                    <strong>Deliverability Score: {addrResult.deliverabilityScore}/100</strong>
                    <span className={`badge ${addrResult.valid ? "ok" : "bad"}`}>
                      {addrResult.valid ? "DELIVERABLE" : "FIX REQUIRED"}
                    </span>
                  </div>
                  <p>
                    Normalized: {addrResult.normalized.address}, {addrResult.normalized.city},{" "}
                    {addrResult.normalized.state} {addrResult.normalized.postalCode}
                  </p>
                  {addrResult.issues.map((i) => (
                    <div key={i} className="sec-result-issue">• {i}</div>
                  ))}
                </div>
              ) : null}
            </div>
          </form>

          <div className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>Multi-Stop VRP Routes</h2>
                <span className="badge info">{routes.length}</span>
              </div>
              <p>Sequence last-mile driver stops using Nearest-Neighbor + 2-Opt optimization.</p>
            </div>
            <form onSubmit={buildSampleRoute} className="sec-inline-form">
              <input value={routeDriver} onChange={(e) => setRouteDriver(e.target.value)} placeholder="Driver name" />
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary btn-sm">
                Build 3-Stop VRP Route
              </button>
            </form>
            {routes.length === 0 ? (
              <div className="sec-empty">
                <MapPin size={20} strokeWidth={1.6} aria-hidden="true" />
                <strong>No multi-stop routes yet</strong>
                <p>Enter a driver name and build a sequenced last-mile delivery batch.</p>
              </div>
            ) : (
              <div className="sec-list">
                {routes.slice(0, 6).map((r) => (
                  <div key={r.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{r.route_code} · {r.driver_name}</strong>
                      <span>{r.completed_stops}/{r.total_stops} stops · {r.planned_date}</span>
                    </div>
                    <span className={`badge ${r.status === "COMPLETED" ? "ok" : "info"}`}>{r.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 5: Cold Chain & IoT */}
      {tab === "coldchain" ? (
        <div className="sec-grid-2">
          <form onSubmit={createColdLot} className="sec-card">
            <div className="sec-card-head">
              <h2>Cold Chain FEFO Lot &amp; IoT Sensor</h2>
              <p>Enforce temperature-zone putaway locks, FEFO expiration, and live excursion alerts.</p>
            </div>
            <div className="sec-form-body">
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>SKU</span>
                  <input value={coldSku} onChange={(e) => setColdSku(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>Lot #</span>
                  <input value={coldLotNum} onChange={(e) => setColdLotNum(e.target.value)} />
                </label>
              </div>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Temp Zone</span>
                  <select value={coldZone} onChange={(e) => setColdZone(e.target.value as "FROZEN" | "CHILLED" | "AMBIENT")}>
                    <option value="FROZEN">FROZEN (-25°C to -15°C)</option>
                    <option value="CHILLED">CHILLED (0°C to 5°C)</option>
                    <option value="AMBIENT">AMBIENT (15°C to 25°C)</option>
                  </select>
                </label>
                <label className="sec-field">
                  <span>Test Sensor (°C)</span>
                  <input type="number" step="0.1" value={sensorTemp} onChange={(e) => setSensorTemp(e.target.value)} />
                </label>
              </div>
              <div className="sec-row-2">
                <button type="submit" disabled={!canOperate || busy} className="btn btn-primary sec-submit">Admit FEFO Lot</button>
                <button type="button" disabled={!canOperate || busy} className="btn btn-ghost sec-submit" onClick={logTempReading}>Log IoT Reading</button>
              </div>
            </div>
          </form>

          <div className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>FEFO Lots &amp; IoT Telemetry</h2>
                <span className="badge info">{coldLots.length} lots · {tempReadings.length} reads</span>
              </div>
              <p>Sorted by earliest expiry with accrued pallet-day storage billing.</p>
            </div>
            {coldLots.length === 0 && tempReadings.length === 0 ? (
              <div className="sec-empty">
                <Snowflake size={20} strokeWidth={1.6} aria-hidden="true" />
                <strong>No cold-chain lots or sensor reads yet</strong>
                <p>Admit a temperature-controlled lot or log a test IoT sensor reading.</p>
              </div>
            ) : (
              <div className="sec-list">
                {coldLots.slice(0, 5).map((l) => (
                  <div key={l.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{l.lpn_code} · {l.sku} ({l.temp_zone})</strong>
                      <span>{l.accruedBilling.palletDays} pallet-days · ${(l.accruedBilling.totalChargeMinor / 100).toFixed(2)} accrued</span>
                    </div>
                    <span className="badge info">{l.status}</span>
                  </div>
                ))}
                {tempReadings.slice(0, 3).map((tr) => (
                  <div key={tr.id} className="sec-item">
                    <div className="sec-item-main">
                      <strong>{tr.sensor_id} ({tr.temp_zone})</strong>
                      <span>Measured {tr.temperature_c}°C</span>
                    </div>
                    <span className={`badge ${tr.excursion ? "bad" : "ok"}`}>
                      {tr.excursion ? "EXCURSION" : "OK"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 6: FTL HOS/DVIR & LTL Cross-Dock */}
      {tab === "compliance" ? (
        <div className="sec-grid-2">
          <form onSubmit={runHosCheck} className="sec-card">
            <div className="sec-card-head">
              <h2>FMCSA HOS Dispatch Pre-Check</h2>
              <p>Validate 11-hour driving &amp; 14-hour duty windows before assigning a driver.</p>
            </div>
            <div className="sec-form-body">
              <div className="sec-row-3">
                <label className="sec-field">
                  <span>11h Drive Left</span>
                  <input type="number" step="0.5" value={hosDrive} onChange={(e) => setHosDrive(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>14h Window Left</span>
                  <input type="number" step="0.5" value={hosWindow} onChange={(e) => setHosWindow(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>Leg Hours</span>
                  <input type="number" step="0.5" value={hosTransit} onChange={(e) => setHosTransit(e.target.value)} />
                </label>
              </div>
              <button type="submit" disabled={busy} className="btn btn-primary sec-submit">
                <ClipboardCheck size={14} /> Check Dispatch Eligibility
              </button>
              {hosResult ? (
                <div className="sec-result-box">
                  <span className={`badge ${hosResult.eligible ? "ok" : "bad"}`}>
                    {hosResult.eligible ? "ELIGIBLE FOR DISPATCH" : "DISPATCH BLOCKED"}
                  </span>
                  {hosResult.blockingReasons.map((r) => (
                    <div key={r} className="sec-result-issue">• {r}</div>
                  ))}
                </div>
              ) : null}
            </div>
          </form>

          <form onSubmit={createManifest} className="sec-card">
            <div className="sec-card-head">
              <div className="sec-card-title-row">
                <h2>LTL Cross-Dock Manifests</h2>
                <span className="badge info">{manifests.length}</span>
              </div>
              <p>Consolidate inbound PRO numbers across hub-and-spoke terminal dock doors.</p>
            </div>
            <div className="sec-form-body">
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Terminal Code</span>
                  <input value={xdockTerm} onChange={(e) => setXdockTerm(e.target.value)} />
                </label>
                <label className="sec-field">
                  <span>Inbound Trailer</span>
                  <input value={xdockIn} onChange={(e) => setXdockIn(e.target.value)} />
                </label>
              </div>
              <label className="sec-field">
                <span>PRO Numbers (comma-separated)</span>
                <input value={xdockPros} onChange={(e) => setXdockPros(e.target.value)} />
              </label>
              <button type="submit" disabled={!canOperate || busy} className="btn btn-primary sec-submit">
                Create Cross-Dock Manifest
              </button>
              {manifests.length > 0 ? (
                <div className="sec-list">
                  {manifests.slice(0, 4).map((m) => (
                    <div key={m.id} className="sec-item">
                      <div className="sec-item-main">
                        <strong>{m.manifest_number} ({m.terminal_code})</strong>
                        <span>Inbound {m.inbound_trailer}</span>
                      </div>
                      <span className="badge info"><CheckCircle2 size={11} /> {m.status}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
