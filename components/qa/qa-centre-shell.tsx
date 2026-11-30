"use client";

import { useState, type ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Building2,
  Cpu,
  Database,
  Gauge,
  History,
  Layers,
  LayoutDashboard,
  MonitorCheck,
  Plug,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  Workflow,
  X,
} from "lucide-react";
import type { QaSectionId, TestExecutionRecord } from "@/lib/qa/types";
import {
  toneClassForStatus,
  type QaOverviewPayload,
  type QaPanelSharedProps,
  type QaRunRequest,
} from "./qa-client-types";
import { QaOverviewPanel, QaReadinessPanel } from "./qa-overview-readiness";
import { QaBusinessPanel } from "./qa-business-panel";
import { QaOperationsPanel } from "./qa-operations-panel";
import { QaAiAgentsPanel, QaOrchestratorPanel } from "./qa-ai-panel";
import { QaIntegrationsPanel, QaWorkflowsPanel } from "./qa-integrations-workflows";
import {
  QaBrowserUxPanel,
  QaDatabasePanel,
  QaPerformancePanel,
  QaSecurityPanel,
} from "./qa-assurance-panel";
import {
  QaBugsPanel,
  QaHistoryPanel,
  QaRegressionPanel,
  QaScenariosPanel,
} from "./qa-governance-panel";

interface SectionNavItem {
  id: QaSectionId;
  num: string;
  label: string;
  icon: ReactNode;
}

const SECTION_GROUPS: Array<{ group: string; items: SectionNavItem[] }> = [
  {
    group: "Overview & Simulation",
    items: [
      { id: "overview", num: "01", label: "Testing Overview", icon: <LayoutDashboard size={15} aria-hidden="true" /> },
      { id: "business", num: "02", label: "Business Simulation", icon: <Building2 size={15} aria-hidden="true" /> },
      { id: "operations", num: "03", label: "Logistics Operations", icon: <Truck size={15} aria-hidden="true" /> },
    ],
  },
  {
    group: "AI & Integrations",
    items: [
      { id: "ai-agents", num: "04", label: "AI Agent Testing", icon: <Bot size={15} aria-hidden="true" /> },
      { id: "orchestrator", num: "05", label: "AI Orchestrator", icon: <Cpu size={15} aria-hidden="true" /> },
      { id: "integrations", num: "06", label: "API Integrations", icon: <Plug size={15} aria-hidden="true" /> },
      { id: "workflows", num: "07", label: "Workflow Testing", icon: <Workflow size={15} aria-hidden="true" /> },
    ],
  },
  {
    group: "Assurance & Hardening",
    items: [
      { id: "security", num: "08", label: "Security & Isolation", icon: <ShieldAlert size={15} aria-hidden="true" /> },
      { id: "performance", num: "09", label: "Performance & Load", icon: <Gauge size={15} aria-hidden="true" /> },
      { id: "database", num: "10", label: "Database Integrity", icon: <Database size={15} aria-hidden="true" /> },
      { id: "browser-ux", num: "11", label: "Browser & UX", icon: <MonitorCheck size={15} aria-hidden="true" /> },
    ],
  },
  {
    group: "Governance & Release",
    items: [
      { id: "regression", num: "12", label: "Regression Testing", icon: <RotateCcw size={15} aria-hidden="true" /> },
      { id: "scenarios", num: "13", label: "Scenarios Library", icon: <Layers size={15} aria-hidden="true" /> },
      { id: "history", num: "14", label: "Execution History", icon: <History size={15} aria-hidden="true" /> },
      { id: "bugs", num: "15", label: "Bug Management", icon: <AlertTriangle size={15} aria-hidden="true" /> },
      { id: "readiness", num: "16", label: "Production Readiness", icon: <ShieldCheck size={15} aria-hidden="true" /> },
    ],
  },
];

const ALL_SECTIONS = SECTION_GROUPS.flatMap((g) => g.items);

export function QaCentreShell({ initialData }: { initialData: QaOverviewPayload }) {
  const [data, setData] = useState<QaOverviewPayload>(initialData);
  const [section, setSection] = useState<QaSectionId>("overview");
  const [activeSandboxId, setActiveSandboxId] = useState<string | null>(
    initialData.businesses.find((b) => b.status === "ACTIVE")?.id ??
      initialData.businesses[0]?.id ??
      null,
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error" | "info"; message: string } | null>(
    null,
  );

  function notify(kind: "ok" | "error" | "info", message: string) {
    setNotice({ kind, message });
  }

  async function refresh() {
    setRefreshing(true);
    try {
      const res = await fetch("/api/qa/overview", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Failed to refresh QA Centre telemetry.");
      }
      setData(json);
      if (
        activeSandboxId &&
        !json.businesses.some((b: { id: string }) => b.id === activeSandboxId)
      ) {
        setActiveSandboxId(json.businesses[0]?.id ?? null);
      } else if (!activeSandboxId && json.businesses.length > 0) {
        setActiveSandboxId(json.businesses[0].id);
      }
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }

  async function runTest(payload: QaRunRequest, label: string): Promise<TestExecutionRecord | null> {
    setNotice(null);
    setBusyAction(label);
    try {
      const res = await fetch("/api/qa/executions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Failed to execute ${label}.`);
      }
      const exe: TestExecutionRecord = json.execution;
      const filedCount = Array.isArray(json.filedBugs) ? json.filedBugs.length : 0;
      await refresh();
      notify(
        exe.status === "PASSED" ? "ok" : "error",
        `${label} finished ${exe.status} (${exe.passedSteps}/${exe.totalSteps} assertions passed in ${exe.durationMs}ms${filedCount > 0 ? `, ${filedCount} bug(s) filed` : ""}).`,
      );
      return exe;
    } catch (err) {
      notify("error", err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  const currentSectionMeta = ALL_SECTIONS.find((s) => s.id === section) ?? ALL_SECTIONS[0];
  const openBugsCount = data.bugs.filter((b) => b.status !== "RESOLVED").length;

  const sharedProps: QaPanelSharedProps = {
    data,
    activeSandboxId,
    busyAction,
    onSelectSection: setSection,
    onSelectSandbox: setActiveSandboxId,
    onRunTest: runTest,
    onRefresh: refresh,
    onNotify: notify,
  };

  return (
    <div className="qa-root">
      {/* Header Bar */}
      <header className="qa-header">
        <div className="qa-header-title">
          <div className="qa-eyebrow">
            Internal Platform Governance · {data.admin.email} ({data.admin.role})
          </div>
          <h1>LogisOps QA &amp; Simulation Centre</h1>
          <p className="qa-muted">
            End-to-end verification, isolated business simulation, AI evaluation, fault injection, security isolation, and production readiness gating.
          </p>
        </div>

        <div className="qa-header-controls">
          <label className="qa-sandbox-picker">
            <span>Target Isolated Sandbox</span>
            <select
              className="ws-select"
              value={activeSandboxId ?? ""}
              onChange={(e) => setActiveSandboxId(e.target.value || null)}
            >
              <option value="">Auto-provision default isolated sandbox</option>
              {data.businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.config.businessName} ({b.status})
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="ws-btn"
            disabled={refreshing}
            onClick={refresh}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
          </button>
        </div>
      </header>

      {/* Mobile Section Selector */}
      <div className="qa-mobile-nav">
        <label className="qa-field">
          <span>QA Section</span>
          <select
            className="ws-select"
            value={section}
            onChange={(e) => setSection(e.target.value as QaSectionId)}
          >
            {SECTION_GROUPS.map((grp) => (
              <optgroup key={grp.group} label={grp.group}>
                {grp.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.num}. {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>

      {/* Busy / Notice Bar */}
      {busyAction && (
        <div className="qa-banner qa-banner-info" role="status" aria-live="polite">
          <Activity size={15} aria-hidden="true" />
          <span>Executing real verification suite: <strong>{busyAction}</strong>...</span>
        </div>
      )}

      {notice && (
        <div
          className={`qa-banner ${
            notice.kind === "ok"
              ? "qa-banner-ok"
              : notice.kind === "error"
                ? "qa-banner-crit"
                : "qa-banner-info"
          }`}
          role="status"
          aria-live="polite"
        >
          <span>{notice.message}</span>
          <button
            type="button"
            className="qa-banner-close"
            aria-label="Dismiss notification"
            onClick={() => setNotice(null)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Main Two-Column Console Body */}
      <div className="qa-workspace">
        <nav aria-label="QA Centre Sections" className="qa-section-rail">
          {SECTION_GROUPS.map((grp) => (
            <div key={grp.group} className="qa-rail-group">
              <div className="qa-rail-heading">{grp.group}</div>
              {grp.items.map((item) => {
                const isActive = section === item.id;
                const badgeCount =
                  item.id === "bugs" && openBugsCount > 0
                    ? openBugsCount
                    : item.id === "business" && data.businesses.length > 0
                      ? data.businesses.length
                      : null;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`qa-rail-btn ${isActive ? "qa-rail-btn-active" : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setSection(item.id)}
                  >
                    <span className="qa-rail-left">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    <span className="qa-rail-meta">
                      {badgeCount !== null ? (
                        <span className="qa-rail-count">{badgeCount}</span>
                      ) : (
                        <span className="qa-rail-num">{item.num}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="qa-stage">
          <div className="qa-stage-bar">
            <div className="qa-stage-title">
              <span className="qa-mono">SECTION {currentSectionMeta.num}</span>
              <h2>{currentSectionMeta.label}</h2>
            </div>
            <span
              className={`qa-status-label ${toneClassForStatus(data.readiness.verdict)}`}
            >
              {data.readiness.verdictLabel}
            </span>
          </div>

          {section === "overview" && <QaOverviewPanel {...sharedProps} />}
          {section === "business" && <QaBusinessPanel {...sharedProps} />}
          {section === "operations" && <QaOperationsPanel {...sharedProps} />}
          {section === "ai-agents" && <QaAiAgentsPanel {...sharedProps} />}
          {section === "orchestrator" && <QaOrchestratorPanel {...sharedProps} />}
          {section === "integrations" && <QaIntegrationsPanel {...sharedProps} />}
          {section === "workflows" && <QaWorkflowsPanel {...sharedProps} />}
          {section === "security" && <QaSecurityPanel {...sharedProps} />}
          {section === "performance" && <QaPerformancePanel {...sharedProps} />}
          {section === "database" && <QaDatabasePanel {...sharedProps} />}
          {section === "browser-ux" && <QaBrowserUxPanel {...sharedProps} />}
          {section === "regression" && <QaRegressionPanel {...sharedProps} />}
          {section === "scenarios" && <QaScenariosPanel {...sharedProps} />}
          {section === "history" && <QaHistoryPanel {...sharedProps} />}
          {section === "bugs" && <QaBugsPanel {...sharedProps} />}
          {section === "readiness" && <QaReadinessPanel {...sharedProps} />}
        </div>
      </div>
    </div>
  );
}
