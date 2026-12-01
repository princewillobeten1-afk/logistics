"use client";

import Link from "next/link";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  FlaskConical,
  Layers,
  Loader2,
  PhoneCall,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import type {
  ReplayExecutionResult,
  SeedWorkspaceResult,
  SimulationRunReport,
} from "@/lib/simulation/engine";
import type {
  FictionalCompanyPresetId,
  ReplayScenarioId,
  SimulationSuiteId,
} from "@/lib/simulation/fixtures";

export interface SimulationPresetSummary {
  id: FictionalCompanyPresetId;
  name: string;
  industry: string;
  corridorSummary: string;
  description: string;
  warehouseCount: number;
  carrierCount: number;
  vehicleCount: number;
  customerCount: number;
  orderCount: number;
  connectorName: string;
}

export interface SimulationReplayOption {
  id: ReplayScenarioId;
  title: string;
  systemLabel: string;
  format: string;
  autonomyMode: string;
  description: string;
  samplePayload: string;
}

export interface WorkspaceCurrentCounts {
  shipments: number;
  warehouses: number;
  carriers: number;
  vehicles: number;
  customers: number;
  connectors: number;
  voiceCalls: number;
}

interface SimulationLabProps {
  orgName: string;
  canOperate: boolean;
  presets: SimulationPresetSummary[];
  replayOptions: SimulationReplayOption[];
  initialCounts: WorkspaceCurrentCounts;
}

type ActiveTab = "suites" | "seeder" | "replay";

const SUITE_CARDS: Array<{
  id: SimulationSuiteId;
  label: string;
  scope: string;
}> = [
  {
    id: "seed_world",
    label: "Fictional World Provisioning",
    scope: "3 fictional logistics companies, 9 warehouses, carriers, fleet, drivers & customers",
  },
  {
    id: "shipment_lifecycle",
    label: "End-to-End Shipment Scenarios",
    scope: "Autonomous cold-chain booking, hazmat approval gates, GPS telemetry & exceptions",
  },
  {
    id: "integrations_api",
    label: "Simulated APIs & Integrations",
    scope: "API key auth, CSV + EDI X12 214 ingestion, idempotency replay, HMAC & SSRF defense",
  },
  {
    id: "voice_calls",
    label: "Voice Agent & Twilio Bridge",
    scope: "Auto-called dock checks, gated refund disputes, Twilio HMAC-SHA1, TwiML & privacy",
  },
  {
    id: "security_controls",
    label: "Security, RBAC & CSRF",
    scope: "Workspace tampering detection, department/branch RBAC, CSRF origin & rate limits",
  },
  {
    id: "tenant_isolation",
    label: "Strict Multi-Tenant Isolation",
    scope: "Zero cross-tenant leakage across shipments, customers, fleet, connectors & voice calls",
  },
  {
    id: "customer_support_channels",
    label: "Omnichannel Customer Support",
    scope: "Telegram & Web Chat multi-turn memory, strict 4-field booking gate, DB sync & safe phrasing",
  },
  {
    id: "platform_modules",
    label: "Documents, BI & 7-Tactics",
    scope: "Tenant document path confinement, 9-dept Executive BI redaction, NLQ & 7 Tactics scorecards",
  },
  {
    id: "live_site_health",
    label: "Full-Site Routes, APIs & Assets",
    scope: "All 26 authenticated pages, 13 core GET APIs, auth redirects, owner 403 boundary & brand logo",
  },
];

export function SimulationLab({
  orgName,
  canOperate,
  presets,
  replayOptions,
  initialCounts,
}: SimulationLabProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("suites");
  const [counts, setCounts] = useState<WorkspaceCurrentCounts>(initialCounts);

  // Suite runner state
  const [runningSuite, setRunningSuite] = useState<string | null>(null);
  const [report, setReport] = useState<SimulationRunReport | null>(null);
  const [suiteError, setSuiteError] = useState<string | null>(null);
  const [expandedChecks, setExpandedChecks] = useState<Record<string, boolean>>({});

  // Seeder state
  const [seedingPreset, setSeedingPreset] = useState<FictionalCompanyPresetId | null>(null);
  const [seedResult, setSeedResult] = useState<SeedWorkspaceResult | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);

  // Replay simulator state
  const [selectedScenarioId, setSelectedScenarioId] = useState<ReplayScenarioId>(
    replayOptions[0]?.id ?? "storefront_order_json",
  );
  const [testDuplicateReplay, setTestDuplicateReplay] = useState(true);
  const [replaying, setReplaying] = useState(false);
  const [replayHistory, setReplayHistory] = useState<ReplayExecutionResult[]>([]);
  const [replayError, setReplayError] = useState<string | null>(null);

  const selectedScenario =
    replayOptions.find((r) => r.id === selectedScenarioId) ?? replayOptions[0];

  async function handleRunSimulation(suites?: SimulationSuiteId[]) {
    setSuiteError(null);
    setRunningSuite(suites && suites.length === 1 ? suites[0] : "ALL");
    try {
      const res = await fetch("/api/simulation/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(suites ? { suites } : {}),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        report?: SimulationRunReport;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.report) {
        setSuiteError(data.error || "Simulation run failed.");
        return;
      }
      setReport(data.report);
    } catch (err) {
      setSuiteError(err instanceof Error ? err.message : "Network error running simulation.");
    } finally {
      setRunningSuite(null);
    }
  }

  async function handleSeedWorkspace(presetId: FictionalCompanyPresetId) {
    setSeedError(null);
    setSeedingPreset(presetId);
    try {
      const res = await fetch("/api/simulation/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presetId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: SeedWorkspaceResult;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.result) {
        setSeedError(data.error || "Failed to populate fictional company data.");
        return;
      }
      setSeedResult(data.result);
      setCounts((prev) => ({
        shipments: prev.shipments + data.result!.counts.shipments,
        warehouses: prev.warehouses + data.result!.counts.warehouses,
        carriers: prev.carriers + data.result!.counts.carriers,
        vehicles: prev.vehicles + data.result!.counts.vehicles,
        customers: prev.customers + data.result!.counts.customers,
        connectors: prev.connectors + 1,
        voiceCalls: prev.voiceCalls + data.result!.counts.voiceCalls,
      }));
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : "Network error seeding workspace.");
    } finally {
      setSeedingPreset(null);
    }
  }

  async function handleReplayScenario() {
    if (!selectedScenario) return;
    setReplayError(null);
    setReplaying(true);
    try {
      const res = await fetch("/api/simulation/replay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scenarioId: selectedScenario.id,
          testDuplicateReplay,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        result?: ReplayExecutionResult;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.result) {
        setReplayError(data.error || "Simulated replay failed.");
        return;
      }
      setReplayHistory((prev) => [data.result!, ...prev].slice(0, 12));
      if (data.result.shipmentReference) {
        setCounts((prev) => ({ ...prev, shipments: prev.shipments + 1 }));
      }
      if (data.result.scenarioId === "twilio_inbound_voice") {
        setCounts((prev) => ({ ...prev, voiceCalls: prev.voiceCalls + 1 }));
      }
    } catch (err) {
      setReplayError(err instanceof Error ? err.message : "Network error executing replay.");
    } finally {
      setReplaying(false);
    }
  }

  function toggleCheckEvidence(id: string) {
    setExpandedChecks((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="sim-root">
      {/* Header Row */}
      <div className="sim-header">
        <div className="sim-header-copy">
          <div className="sim-eyebrow">
            {orgName} · Isolated Multi-Tenant Sandbox &amp; Fictional Logistics World
          </div>
          <h1 className="sim-title">Logistics Simulation Lab</h1>
          <p className="sim-desc">
            Test end-to-end shipments, multi-format external APIs, autonomous Voice Agent calls,
            RBAC security, and multi-tenant isolation using self-contained fictional companies—no
            real company integrations or external credentials required.
          </p>
        </div>

        <div className="sim-header-actions">
          <button
            type="button"
            disabled={!canOperate || runningSuite !== null}
            onClick={() => {
              setActiveTab("suites");
              void handleRunSimulation();
            }}
            className="ws-btn ws-btn-primary"
          >
            {runningSuite === "ALL" ? (
              <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            ) : (
              <Play size={15} aria-hidden="true" />
            )}
            <span>
              {runningSuite === "ALL" ? `Running ${SUITE_CARDS.length} Suites…` : `Run Full Simulation (${SUITE_CARDS.length} Suites)`}
            </span>
          </button>
        </div>
      </div>

      {/* Workspace Snapshot Strip */}
      <div className="sim-snapshot-grid">
        {[
          { label: "Active Shipments", value: counts.shipments, href: "/shipments" },
          { label: "Warehouses", value: counts.warehouses, href: "/warehouses" },
          { label: "Fleet & Carriers", value: `${counts.vehicles} / ${counts.carriers}`, href: "/fleet" },
          { label: "Customers", value: counts.customers, href: "/customers" },
          { label: "Connectors", value: counts.connectors, href: "/integrations" },
          { label: "Voice Calls", value: counts.voiceCalls, href: "/voice-agent" },
        ].map((stat) => (
          <Link key={stat.label} href={stat.href} className="sim-snapshot-card">
            <span className="sim-snapshot-label">{stat.label}</span>
            <span className="sim-snapshot-val">{stat.value}</span>
          </Link>
        ))}
      </div>

      {/* Segmented Navigation Tabs */}
      <div role="tablist" aria-label="Simulation Lab sections" className="sim-tabs">
        {(
          [
            { id: "suites", label: "End-to-End Verification Suites", icon: ShieldCheck },
            { id: "seeder", label: "Fictional Company Seeder", icon: Database },
            { id: "replay", label: "Simulated API & Voice Replay", icon: Send },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-active={active}
              onClick={() => setActiveTab(tab.id)}
              className="sim-tab-btn"
            >
              <Icon size={14} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {/* TAB 1: Verification Suites */}
        {activeTab === "suites" ? (
          <motion.section
            key="suites"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="sim-section"
          >
            {suiteError ? (
              <div role="alert" className="sim-alert-crit">
                {suiteError}
              </div>
            ) : null}

            {/* Individual Suite Launchers */}
            <div className="sim-suites-grid">
              {SUITE_CARDS.map((card) => {
                const suiteReport = report?.suites.find((s) => s.suite === card.id);
                const isRunning = runningSuite === card.id || runningSuite === "ALL";
                return (
                  <div key={card.id} className="sim-suite-card">
                    <div>
                      <div className="sim-suite-head">
                        <h2 className="sim-suite-title">{card.label}</h2>
                        {suiteReport ? (
                          <span
                            className="sim-suite-badge"
                            data-ok={suiteReport.failed === 0}
                          >
                            {suiteReport.failed === 0 ? (
                              <CheckCircle2 size={14} aria-hidden="true" />
                            ) : (
                              <XCircle size={14} aria-hidden="true" />
                            )}
                            {suiteReport.passed}/{suiteReport.checks.length} passed
                          </span>
                        ) : null}
                      </div>
                      <p className="sim-suite-scope">{card.scope}</p>
                    </div>

                    <div className="sim-suite-foot">
                      <span className="sim-suite-meta">
                        {suiteReport ? `${suiteReport.durationMs} ms` : "Ephemeral sandbox"}
                      </span>
                      <button
                        type="button"
                        disabled={!canOperate || runningSuite !== null}
                        onClick={() => void handleRunSimulation([card.id])}
                        className="ws-btn ws-btn-secondary ws-btn-sm"
                      >
                        {isRunning ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Play size={13} aria-hidden="true" />
                        )}
                        <span>Run Suite</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Detailed Verification Report */}
            {report ? (
              <div className="sim-report-panel">
                <div className="sim-report-head">
                  <div>
                    <div className="sim-report-title">Simulation Run Report</div>
                    <div className="sim-report-sub">
                      Run {report.runId} · {report.passedChecks}/{report.totalChecks} checks passed ·{" "}
                      {report.totalDurationMs} ms · Ephemeral tenants purged cleanly
                    </div>
                  </div>
                  <span
                    className="sim-suite-badge"
                    data-ok={report.failedChecks === 0}
                  >
                    {report.failedChecks === 0 ? (
                      <CheckCircle2 size={16} aria-hidden="true" />
                    ) : (
                      <XCircle size={16} aria-hidden="true" />
                    )}
                    {report.failedChecks === 0
                      ? "All Checks Verified"
                      : `${report.failedChecks} Check(s) Failed`}
                  </span>
                </div>

                {report.failedChecks > 0 && report.fixRecommendations?.length > 0 ? (
                  <div
                    role="alert"
                    className="sim-alert-crit"
                    style={{ margin: "0 0 1rem 0", display: "grid", gap: "0.75rem" }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontWeight: 600 }}>
                      <AlertTriangle size={16} aria-hidden="true" />
                      <span>
                        Detected Errors &amp; Recommended Fixes ({report.fixRecommendations.length})
                      </span>
                    </div>
                    {report.fixRecommendations.map((rec) => (
                      <div
                        key={rec.checkId}
                        style={{
                          padding: "0.75rem",
                          borderRadius: "0.5rem",
                          background: "rgba(0,0,0,0.18)",
                          display: "grid",
                          gap: "0.35rem",
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>
                          {rec.title} — <span style={{ opacity: 0.9 }}>{rec.error}</span>
                        </div>
                        <div>
                          <strong>Recommended Fix:</strong> {rec.recommendation}
                        </div>
                        {rec.fixSteps.length > 0 ? (
                          <ol style={{ margin: 0, paddingLeft: "1.25rem", display: "grid", gap: "0.2rem" }}>
                            {rec.fixSteps.map((fs, i) => (
                              <li key={i}>{fs}</li>
                            ))}
                          </ol>
                        ) : null}
                        {rec.likelyFiles.length > 0 ? (
                          <div style={{ fontFamily: "monospace", fontSize: "0.8rem", opacity: 0.85 }}>
                            Inspect files: {rec.likelyFiles.join(", ")}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="sim-table-wrap">
                  <table className="sim-table">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Suite &amp; Scenario</th>
                        <th>Outcome</th>
                        <th className="col-right">Duration</th>
                        <th className="col-right">Evidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.suites.flatMap((suite) =>
                        suite.checks.map((check) => {
                          const isOpen = Boolean(expandedChecks[check.id]);
                          return (
                            <tr key={check.id}>
                              <td>
                                <span
                                  className="sim-suite-badge"
                                  data-ok={check.passed}
                                >
                                  {check.passed ? (
                                    <CheckCircle2 size={14} aria-hidden="true" />
                                  ) : (
                                    <XCircle size={14} aria-hidden="true" />
                                  )}
                                  {check.passed ? "Passed" : "Failed"}
                                </span>
                              </td>
                              <td>
                                <div className="sim-check-title">{check.title}</div>
                                <div className="sim-check-suite">{suite.label}</div>
                              </td>
                              <td>
                                <div>{check.summary}</div>
                                {!check.passed && check.recommendation ? (
                                  <div
                                    className="sim-alert-crit"
                                    style={{ marginTop: "0.5rem", padding: "0.6rem 0.75rem", display: "grid", gap: "0.3rem" }}
                                  >
                                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 600 }}>
                                      <Wrench size={13} aria-hidden="true" />
                                      <span>Recommended Fix</span>
                                    </div>
                                    <div>{check.recommendation}</div>
                                    {check.fixSteps && check.fixSteps.length > 0 ? (
                                      <ol style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "0.15rem" }}>
                                        {check.fixSteps.map((fs, i) => (
                                          <li key={i}>{fs}</li>
                                        ))}
                                      </ol>
                                    ) : null}
                                    {check.likelyFiles && check.likelyFiles.length > 0 ? (
                                      <div style={{ fontFamily: "monospace", fontSize: "0.78rem", opacity: 0.85 }}>
                                        Inspect files: {check.likelyFiles.join(", ")}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                                {isOpen ? (
                                  <pre className="sim-code-pre">
                                    {JSON.stringify(check.evidence, null, 2)}
                                  </pre>
                                ) : null}
                              </td>
                              <td className="col-right tabular-nums">
                                {check.durationMs} ms
                              </td>
                              <td className="col-right">
                                <button
                                  type="button"
                                  onClick={() => toggleCheckEvidence(check.id)}
                                  className="ws-btn ws-btn-secondary ws-btn-sm"
                                >
                                  <span>{isOpen ? "Hide" : "Inspect"}</span>
                                  {isOpen ? (
                                    <ChevronUp size={13} aria-hidden="true" />
                                  ) : (
                                    <ChevronDown size={13} aria-hidden="true" />
                                  )}
                                </button>
                              </td>
                            </tr>
                          );
                        }),
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="sim-empty-card">
                <FlaskConical size={24} className="sim-empty-icon" aria-hidden="true" />
                <div className="sim-empty-title">
                  Ready to run isolated multi-tenant simulation
                </div>
                <p className="sim-empty-desc">
                  Click Run Full Simulation to spin up 3 fictional companies in isolated sandbox
                  tenants, verify end-to-end shipments, APIs, voice calls, security, and tenant
                  isolation, and automatically purge ephemeral test orgs afterward.
                </p>
                <button
                  type="button"
                  disabled={!canOperate || runningSuite !== null}
                  onClick={() => void handleRunSimulation()}
                  className="ws-btn ws-btn-primary"
                >
                  <Play size={14} aria-hidden="true" />
                  <span>Run All {SUITE_CARDS.length} Suites</span>
                </button>
              </div>
            )}
          </motion.section>
        ) : null}

        {/* TAB 2: Fictional Company Seeder */}
        {activeTab === "seeder" ? (
          <motion.section
            key="seeder"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="sim-section"
          >
            {seedError ? (
              <div role="alert" className="sim-alert-crit">
                {seedError}
              </div>
            ) : null}

            {seedResult ? (
              <div className="sim-alert-ok">
                <div>
                  <div className="sim-alert-ok-head">
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <span>
                      {seedResult.companyName} populated into {orgName}
                    </span>
                  </div>
                  <div className="sim-alert-ok-sub">{seedResult.summary}</div>
                </div>
                <div className="sim-quick-links">
                  <Link href="/shipments" className="sim-quick-link">
                    View Shipments
                  </Link>
                  <Link href="/warehouses" className="sim-quick-link">
                    Warehouses
                  </Link>
                  <Link href="/voice-agent" className="sim-quick-link">
                    Voice Agent
                  </Link>
                  <Link href="/approvals" className="sim-quick-link">
                    Approvals
                  </Link>
                  <Link href="/exceptions" className="sim-quick-link">
                    Exceptions
                  </Link>
                </div>
              </div>
            ) : null}

            <div className="sim-presets-grid">
              {presets.map((preset) => {
                const isSeeding = seedingPreset === preset.id;
                return (
                  <div key={preset.id} className="sim-preset-card">
                    <div>
                      <div className="sim-preset-meta">
                        {preset.industry} · {preset.corridorSummary}
                      </div>
                      <h2 className="sim-preset-title">{preset.name}</h2>
                      <p className="sim-preset-desc">{preset.description}</p>

                      <dl className="sim-preset-dl">
                        <div>
                          <dt>Warehouses</dt>
                          <dd>{preset.warehouseCount} sites</dd>
                        </div>
                        <div>
                          <dt>Carriers &amp; Fleet</dt>
                          <dd>
                            {preset.carrierCount} carriers · {preset.vehicleCount} units
                          </dd>
                        </div>
                        <div>
                          <dt>Customers</dt>
                          <dd>{preset.customerCount} accounts</dd>
                        </div>
                        <div>
                          <dt>Live Shipments</dt>
                          <dd>{preset.orderCount} multi-stage + 2 voice calls</dd>
                        </div>
                      </dl>
                    </div>

                    <button
                      type="button"
                      disabled={!canOperate || seedingPreset !== null}
                      onClick={() => void handleSeedWorkspace(preset.id)}
                      className="ws-btn ws-btn-primary"
                    >
                      {isSeeding ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Database size={14} aria-hidden="true" />
                      )}
                      <span>{isSeeding ? "Populating Workspace…" : `Load ${preset.name}`}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.section>
        ) : null}

        {/* TAB 3: Simulated API, Webhook & Voice Replay */}
        {activeTab === "replay" ? (
          <motion.section
            key="replay"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="sim-section"
          >
            {replayError ? (
              <div role="alert" className="sim-alert-crit">
                {replayError}
              </div>
            ) : null}

            <div className="sim-replay-grid">
              {/* Left: Scenario Picker & Payload Preview */}
              <div className="sim-replay-card">
                <div>
                  <h2 className="sim-replay-title">Select External Integration Scenario</h2>
                  <p className="sim-replay-sub">
                    Fires realistic signed payloads directly through LogisOps&apos; ingestion,
                    autonomous planning, or Voice Agent pipelines inside {orgName}.
                  </p>
                </div>

                <div className="sim-scenario-list">
                  {replayOptions.map((opt) => {
                    const active = opt.id === selectedScenarioId;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-active={active}
                        onClick={() => setSelectedScenarioId(opt.id)}
                        className="sim-scenario-btn"
                      >
                        <div className="sim-scenario-head">
                          <span className="sim-scenario-name">{opt.title}</span>
                          <span className="sim-scenario-format">{opt.format}</span>
                        </div>
                        <div className="sim-scenario-meta">
                          {opt.systemLabel} · {opt.autonomyMode.replace(/_/g, " ")}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedScenario ? (
                  <div>
                    <div className="sim-payload-label">
                      Sample Wire Payload ({selectedScenario.format})
                    </div>
                    <pre className="sim-code-pre">{selectedScenario.samplePayload}</pre>
                  </div>
                ) : null}

                <label>
                  <input
                    type="checkbox"
                    checked={testDuplicateReplay}
                    onChange={(e) => setTestDuplicateReplay(e.target.checked)}
                    disabled={selectedScenario?.id === "twilio_inbound_voice"}
                  />
                  <span>
                    Also fire duplicate replay with same idempotency key to verify deduplication
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!canOperate || replaying}
                  onClick={() => void handleReplayScenario()}
                  className="ws-btn ws-btn-primary"
                >
                  {replaying ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : selectedScenario?.id === "twilio_inbound_voice" ? (
                    <PhoneCall size={14} aria-hidden="true" />
                  ) : (
                    <Send size={14} aria-hidden="true" />
                  )}
                  <span>
                    {replaying ? "Dispatching Simulated Payload…" : "Execute Simulated Event"}
                  </span>
                </button>
              </div>

              {/* Right: Live Execution Traces */}
              <div className="sim-replay-card">
                <div className="sim-replay-card-head">
                  <h2 className="sim-replay-title">Live Execution Trace</h2>
                  {replayHistory.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setReplayHistory([])}
                      className="ws-btn ws-btn-secondary ws-btn-sm"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  ) : null}
                </div>

                {replayHistory.length === 0 ? (
                  <div className="sim-empty-card">
                    <Layers size={20} className="sim-empty-icon" aria-hidden="true" />
                    <div className="sim-empty-title">
                      No simulated events dispatched in this session yet.
                    </div>
                    <p className="sim-empty-desc">
                      Pick a scenario on the left and click Execute Simulated Event to inspect
                      HMAC signatures, deduplication, and downstream agent responses.
                    </p>
                  </div>
                ) : (
                  <div className="sim-trace-list">
                    {replayHistory.map((item, idx) => (
                      <div key={`${item.idempotencyKey}-${idx}`} className="sim-trace-item">
                        <div className="sim-scenario-head">
                          <span className="sim-scenario-name">{item.title}</span>
                          <span className="sim-suite-badge" data-ok={item.ok}>
                            {item.ok ? (
                              <CheckCircle2 size={13} aria-hidden="true" />
                            ) : (
                              <XCircle size={13} aria-hidden="true" />
                            )}
                            {item.status}
                          </span>
                        </div>

                        <div className="sim-trace-meta">
                          {item.format} · HMAC {item.hmacVerified ? "Verified" : "Failed"} (
                          {item.hmacSignature})
                          {item.duplicateTested
                            ? ` · Duplicate Replay ${item.duplicateSkipped ? "Deduplicated" : "Not Skipped"}`
                            : ""}
                        </div>

                        <div className="sim-trace-summary">{item.summary}</div>

                        {item.shipmentReference ? (
                          <div>
                            <Link
                              href={`/shipments/${encodeURIComponent(item.shipmentReference)}`}
                              className="sim-quick-link"
                            >
                              <span>Open Shipment {item.shipmentReference}</span>{" "}
                              <ExternalLink size={12} aria-hidden="true" />
                            </Link>
                          </div>
                        ) : null}

                        <pre className="sim-code-pre">
                          {JSON.stringify(item.responsePayload, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </motion.section>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
