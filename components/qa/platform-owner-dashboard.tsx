"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Building2,
  Cpu,
  FlaskConical,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import type {
  PlatformFailureCategory,
  PlatformOwnerTelemetry,
} from "@/lib/qa/platform-telemetry";

type TimeWindow = "24H" | "7D" | "ALL";
type FailureFilter = "ALL" | PlatformFailureCategory;
type OrgScopeFilter = "CUSTOMER" | "SANDBOX" | "ALL";

function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const min = String(d.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

function severityToneClass(severity: string): string {
  switch (severity) {
    case "CRITICAL":
    case "HIGH":
      return "qa-tone-crit";
    case "MEDIUM":
      return "qa-tone-warn";
    default:
      return "qa-tone-neutral";
  }
}

function verdictToneClass(verdict: string): string {
  if (verdict === "READY_FOR_PRODUCTION_DEPLOYMENT") return "qa-tone-ok";
  if (
    verdict === "READY_FOR_CONTROLLED_PILOT" ||
    verdict === "READY_WITH_OUTSTANDING_LIMITATIONS"
  ) {
    return "qa-tone-warn";
  }
  return "qa-tone-crit";
}

function formatVerdictLabel(verdict: string): string {
  switch (verdict) {
    case "READY_FOR_PRODUCTION_DEPLOYMENT":
      return "Production Ready";
    case "READY_FOR_CONTROLLED_PILOT":
      return "Controlled Pilot Ready";
    case "READY_WITH_OUTSTANDING_LIMITATIONS":
      return "Ready with Limitations";
    case "NOT_READY_FOR_PRODUCTION":
      return "Not Ready (Blockers)";
    default:
      return verdict.replace(/_/g, " ");
  }
}

function matchesWindow(iso: string | null | undefined, window: TimeWindow, anchorIso: string): boolean {
  if (window === "ALL") return true;
  if (!iso) return false;
  const t = new Date(iso).getTime();
  const anchor = new Date(anchorIso).getTime();
  if (!Number.isFinite(t) || !Number.isFinite(anchor)) return true;
  const spanMs = window === "24H" ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  return t >= anchor - spanMs;
}

export function PlatformOwnerDashboard({
  initialData,
}: {
  initialData: PlatformOwnerTelemetry;
}) {
  const [data, setData] = useState<PlatformOwnerTelemetry>(initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("ALL");
  const [failureCategory, setFailureCategory] = useState<FailureFilter>("ALL");
  const [orgScope, setOrgScope] = useState<OrgScopeFilter>("CUSTOMER");
  const [searchQuery, setSearchQuery] = useState("");

  async function handleRefresh() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/platform-admin/overview", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Unable to refresh platform owner telemetry.");
      }
      setData(json as PlatformOwnerTelemetry);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const windowedFailures = useMemo(
    () =>
      data.failures.events.filter((ev) =>
        matchesWindow(ev.occurredAt, timeWindow, data.owner.generatedAt),
      ),
    [data.failures.events, data.owner.generatedAt, timeWindow],
  );

  const failureCategoryCounts = useMemo(() => {
    const counts: Record<FailureFilter, number> = {
      ALL: windowedFailures.length,
      AUTH: 0,
      INTEGRATION: 0,
      QUEUE: 0,
      AI_AGENT: 0,
      EXCEPTION: 0,
      QA: 0,
    };
    for (const ev of windowedFailures) {
      counts[ev.source] = (counts[ev.source] ?? 0) + 1;
    }
    return counts;
  }, [windowedFailures]);

  const filteredFailures = useMemo(() => {
    return windowedFailures.filter((ev) => {
      if (failureCategory !== "ALL" && ev.source !== failureCategory) return false;
      if (!normalizedQuery) return true;
      const hay = `${ev.source} ${ev.title} ${ev.detail} ${ev.actorOrEntity} ${ev.orgName ?? ""} ${ev.orgSlug ?? ""}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [windowedFailures, failureCategory, normalizedQuery]);

  const filteredSignups = useMemo(() => {
    return data.signups.recentSignups.filter((u) => {
      if (!matchesWindow(u.createdAt, timeWindow, data.owner.generatedAt)) {
        return false;
      }
      if (!normalizedQuery) return true;
      const hay = `${u.email} ${u.name ?? ""} ${u.orgName} ${u.orgSlug} ${u.role}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [data.signups.recentSignups, data.owner.generatedAt, timeWindow, normalizedQuery]);

  const filteredOrgs = useMemo(() => {
    return data.orgs.filter((org) => {
      if (orgScope === "CUSTOMER" && org.isSandbox) return false;
      if (orgScope === "SANDBOX" && !org.isSandbox) return false;
      if (!normalizedQuery) return true;
      const hay = `${org.name} ${org.slug}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [data.orgs, orgScope, normalizedQuery]);

  return (
    <div className="qa-root po-root">
      <header className="qa-header">
        <div className="qa-header-title">
          <span className="qa-eyebrow">Platform Builder Telemetry · Owner Only</span>
          <h1>Platform Owner Dashboard</h1>
          <p className="qa-muted">
            Signed in as <span className="qa-mono">{data.owner.email}</span> · Store:{" "}
            <span className="qa-mono">{data.owner.storageMode}</span> · Synced{" "}
            <span className="qa-mono">{formatUtcTimestamp(data.owner.generatedAt)}</span>
          </p>
        </div>

        <div className="qa-header-controls">
          <Link href="/qa-centre" className="ws-btn">
            <ShieldAlert size={14} aria-hidden="true" />
            <span>QA &amp; Simulation Centre</span>
          </Link>
          <Link href="/simulation" className="ws-btn">
            <FlaskConical size={14} aria-hidden="true" />
            <span>Simulation Lab</span>
          </Link>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            onClick={handleRefresh}
            disabled={refreshing}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={refreshing ? "animate-spin" : undefined}
            />
            <span>{refreshing ? "Refreshing…" : "Refresh Telemetry"}</span>
          </button>
        </div>
      </header>

      {error ? (
        <div className="qa-banner qa-banner-crit" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="qa-banner-close"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <section aria-label="Platform key metrics" className="qa-kpi-grid">
        <article className="qa-kpi-card">
          <div className="qa-kpi-label">Customer Signups</div>
          <div className="qa-kpi-value qa-num">{data.signups.totalCustomerUsers}</div>
          <div className="qa-kpi-sub">
            <span className="qa-num">{data.signups.signupsLast24h}</span> in 24h ·{" "}
            <span className="qa-num">{data.signups.signupsLast7d}</span> in 7d ·{" "}
            <span className="qa-num">{data.signups.totalCustomerOrgs}</span> customer orgs
          </div>
        </article>

        <article className="qa-kpi-card">
          <div className="qa-kpi-label">Active Sessions &amp; Tenants</div>
          <div className="qa-kpi-value qa-num">{data.signups.activeSessions}</div>
          <div className="qa-kpi-sub">
            <span className="qa-num">{data.signups.activeCustomerOrgs}</span> active customer workspaces ·{" "}
            <span className="qa-num">{data.signups.totalSandboxOrgs}</span> QA sandboxes
          </div>
        </article>

        <article className="qa-kpi-card">
          <div className="qa-kpi-label">Platform Failures</div>
          <div
            className={`qa-kpi-value qa-num ${data.failures.totalFailures > 0 ? "qa-tone-crit" : "qa-tone-ok"}`}
          >
            {data.failures.totalFailures}
          </div>
          <div className="qa-kpi-sub">
            <span className="qa-num">{data.failures.failedLogins}</span> auth ·{" "}
            <span className="qa-num">{data.failures.failedIntegrationEvents}</span> integrations ·{" "}
            <span className="qa-num">{data.failures.deadWorkItems}</span> dead queue ·{" "}
            <span className="qa-num">{data.failures.openExceptions}</span> exceptions
          </div>
        </article>

        <article className="qa-kpi-card">
          <div className="qa-kpi-label">AI &amp; QA Readiness</div>
          <div className={`qa-kpi-value qa-num ${verdictToneClass(data.health.qa.readinessVerdict)}`}>
            {data.health.ai.successRatePct}% AI
          </div>
          <div className="qa-kpi-sub">
            <span className="qa-num">{data.health.ai.totalRuns}</span> AI runs ·{" "}
            <span className={verdictToneClass(data.health.qa.readinessVerdict)}>
              {formatVerdictLabel(data.health.qa.readinessVerdict)}
            </span>{" "}
            (<span className="qa-num">{data.health.qa.readinessScore}</span>/100)
          </div>
        </article>
      </section>

      <section className="qa-panel po-controls-panel" aria-label="Telemetry filters">
        <div className="qa-filter-bar">
          <div className="qa-search-field po-search-wrap">
            <Search size={14} aria-hidden="true" className="po-search-icon" />
            <input
              type="search"
              className="ws-input po-search-input"
              placeholder="Search signups, failed emails, organizations, errors, or agents…"
              aria-label="Search platform telemetry"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="po-segmented" role="group" aria-label="Time window">
            {(["24H", "7D", "ALL"] as TimeWindow[]).map((win) => (
              <button
                key={win}
                type="button"
                className={`po-seg-btn ${timeWindow === win ? "po-seg-btn-active" : ""}`}
                aria-pressed={timeWindow === win}
                onClick={() => setTimeWindow(win)}
              >
                {win === "ALL" ? "All Time" : `Last ${win.toLowerCase()}`}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="qa-panel" aria-label="Multi-layer failure monitor">
        <div className="qa-panel-head">
          <div>
            <h3>
              <AlertTriangle size={15} aria-hidden="true" className="po-inline-icon" /> Multi-Layer Failure Monitor
            </h3>
            <p className="qa-muted">
              Failed sign-ins, failed integration deliveries, dead-letter queue jobs, AI run errors, open operational exceptions, and QA test/bug failures across all workspaces.
            </p>
          </div>
          <div className="qa-meta-row qa-mono">
            <span>Auth {data.failures.failedLogins}</span>
            <span>·</span>
            <span>Integrations {data.failures.failedIntegrationEvents}</span>
            <span>·</span>
            <span>Queue {data.failures.deadWorkItems}</span>
            <span>·</span>
            <span>AI {data.failures.failedAgentRuns}</span>
            <span>·</span>
            <span>Exceptions {data.failures.openExceptions}</span>
            <span>·</span>
            <span>QA Bugs {data.failures.openQaBugs}</span>
          </div>
        </div>

        <div className="po-tab-strip" role="tablist" aria-label="Failure category filter">
          {(
            [
              ["ALL", "All Layers"],
              ["AUTH", "Auth"],
              ["INTEGRATION", "Integrations"],
              ["QUEUE", "Work Queue"],
              ["AI_AGENT", "AI Agents"],
              ["EXCEPTION", "Exceptions"],
              ["QA", "QA & Bugs"],
            ] as Array<[FailureFilter, string]>
          ).map(([cat, label]) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={failureCategory === cat}
              className={`po-tab-btn ${failureCategory === cat ? "po-tab-btn-active" : ""}`}
              onClick={() => setFailureCategory(cat)}
            >
              <span>{label}</span>
              <span className="qa-num">{failureCategoryCounts[cat] ?? 0}</span>
            </button>
          ))}
        </div>

        {filteredFailures.length === 0 ? (
          <div className="qa-empty">
            <ShieldCheck size={16} aria-hidden="true" className="qa-tone-ok" />
            <span>No failures recorded for the selected category and time window.</span>
          </div>
        ) : (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Layer</th>
                  <th>Severity</th>
                  <th>Failure &amp; Diagnostics</th>
                  <th>Workspace</th>
                  <th>Actor / Entity</th>
                  <th>Occurred</th>
                </tr>
              </thead>
              <tbody>
                {filteredFailures.map((ev) => (
                  <tr key={ev.id}>
                    <td className="qa-mono qa-nowrap">{ev.source}</td>
                    <td>
                      <span className={`qa-status-label ${severityToneClass(ev.severity)}`}>
                        {ev.severity}
                      </span>
                    </td>
                    <td>
                      <div className="qa-cell-title">{ev.title}</div>
                      <div className="qa-cell-sub">{ev.detail}</div>
                    </td>
                    <td>
                      {ev.orgName ? (
                        <>
                          <div className="qa-cell-title">{ev.orgName}</div>
                          <div className="qa-cell-sub qa-mono">
                            {ev.isSandbox ? "QA SANDBOX" : "CUSTOMER"} · {ev.orgSlug}
                          </div>
                        </>
                      ) : (
                        <span className="qa-muted qa-mono">UNSCOPED / AUTH</span>
                      )}
                    </td>
                    <td className="qa-mono">{ev.actorOrEntity}</td>
                    <td className="qa-mono qa-nowrap">{formatUtcTimestamp(ev.occurredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="po-split-grid">
        <section className="qa-panel" aria-label="Recent customer signups">
          <div className="qa-panel-head">
            <div>
              <h3>
                <UserPlus size={15} aria-hidden="true" className="po-inline-icon" /> Customer Signups Ledger
              </h3>
              <p className="qa-muted">
                Real customer workspace registrations (isolated QA sandbox operators excluded).
              </p>
            </div>
            <span className="qa-mono qa-muted">
              Showing {filteredSignups.length} of {data.signups.totalCustomerUsers}
            </span>
          </div>

          {filteredSignups.length === 0 ? (
            <div className="qa-empty">
              <UserPlus size={16} aria-hidden="true" />
              <span>No customer signups match the current filter.</span>
            </div>
          ) : (
            <div className="qa-table-wrap">
              <table className="qa-table">
                <thead>
                  <tr>
                    <th>Account</th>
                    <th>Workspace</th>
                    <th>Role</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSignups.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="qa-cell-title">{u.name || u.email}</div>
                        <div className="qa-cell-sub qa-mono">{u.email}</div>
                      </td>
                      <td>
                        <div className="qa-cell-title">{u.orgName}</div>
                        <div className="qa-cell-sub qa-mono">{u.orgSlug}</div>
                      </td>
                      <td className="qa-mono qa-nowrap">
                        {u.role} · {u.active ? "ACTIVE" : "DISABLED"}
                      </td>
                      <td className="qa-mono qa-nowrap">
                        <div>{formatUtcTimestamp(u.createdAt)}</div>
                        <div className="qa-cell-sub">
                          Last login: {formatUtcTimestamp(u.lastLoginAt)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="qa-panel" aria-label="AI, integrations, and QA health">
          <div className="qa-panel-head">
            <div>
              <h3>
                <Cpu size={15} aria-hidden="true" className="po-inline-icon" /> AI, Integrations &amp; QA Health
              </h3>
              <p className="qa-muted">
                Aggregate execution reliability across Gemini orchestration, external connectors, and internal QA readiness.
              </p>
            </div>
            <span
              className={`qa-status-label ${verdictToneClass(data.health.qa.readinessVerdict)}`}
              title={data.health.qa.readinessVerdict}
            >
              {formatVerdictLabel(data.health.qa.readinessVerdict)}
            </span>
          </div>

          <dl className="po-metric-list">
            <div className="po-metric-row">
              <dt>AI Agent Runs</dt>
              <dd className="qa-num">
                {data.health.ai.totalRuns} total · {data.health.ai.failedRuns} failed ·{" "}
                {data.health.ai.successRatePct}% success
              </dd>
            </div>
            <div className="po-metric-row">
              <dt>AI Latency &amp; Queue</dt>
              <dd className="qa-num">
                {data.health.ai.avgLatencyMs}ms avg · {data.health.ai.pendingOrRunningWork} queued jobs ·{" "}
                {data.failures.deadWorkItems} dead
              </dd>
            </div>
            <div className="po-metric-row">
              <dt>Integration Connectors</dt>
              <dd className="qa-num">
                {data.health.integrations.activeConnectors} active ·{" "}
                {data.health.integrations.activeMocks} QA mocks
              </dd>
            </div>
            <div className="po-metric-row">
              <dt>Integration Events</dt>
              <dd className="qa-num">
                {data.health.integrations.totalEvents} events ·{" "}
                {data.health.integrations.failedEvents} failed ·{" "}
                {data.health.integrations.successRatePct}% ok ·{" "}
                {data.health.integrations.avgLatencyMs}ms avg
              </dd>
            </div>
            <div className="po-metric-row">
              <dt>QA Suite &amp; Bugs</dt>
              <dd className="qa-num">
                {data.health.qa.passedRuns}/{data.health.qa.totalExecuted} runs passed ·{" "}
                {data.health.qa.openBugs} open bugs ({data.health.qa.criticalOrHighBugs} crit/high)
              </dd>
            </div>
            <div className="po-metric-row">
              <dt>Authorized Owners</dt>
              <dd className="qa-mono">{data.owner.allowlistEmails.join(" · ")}</dd>
            </div>
          </dl>

          <div className="qa-form-actions">
            <Link href="/qa-centre" className="ws-btn">
              <Activity size={14} aria-hidden="true" />
              <span>Open 16-Module QA Suite</span>
            </Link>
            <Link href="/simulation" className="ws-btn">
              <FlaskConical size={14} aria-hidden="true" />
              <span>Open Simulation Lab</span>
            </Link>
          </div>
        </section>
      </div>

      <section className="qa-panel" aria-label="Organization and tenant directory">
        <div className="qa-panel-head">
          <div>
            <h3>
              <Building2 size={15} aria-hidden="true" className="po-inline-icon" /> Organization Directory
            </h3>
            <p className="qa-muted">
              Every registered customer tenant and isolated QA simulation sandbox across the platform.
            </p>
          </div>

          <div className="po-segmented" role="tablist" aria-label="Workspace scope">
            {(
              [
                ["CUSTOMER", "Customers"],
                ["SANDBOX", "QA Sandboxes"],
                ["ALL", "All Tenants"],
              ] as Array<[OrgScopeFilter, string]>
            ).map(([scope, label]) => (
              <button
                key={scope}
                type="button"
                role="tab"
                aria-selected={orgScope === scope}
                className={`po-seg-btn ${orgScope === scope ? "po-seg-btn-active" : ""}`}
                onClick={() => setOrgScope(scope)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredOrgs.length === 0 ? (
          <div className="qa-empty">
            <Building2 size={16} aria-hidden="true" />
            <span>No workspaces found in this view.</span>
          </div>
        ) : (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Scope &amp; Status</th>
                  <th>Members</th>
                  <th>Shipments</th>
                  <th>Connectors</th>
                  <th>Failures</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrgs.map((org) => {
                  const totalOrgFailures =
                    org.openExceptionCount +
                    org.failedWorkItemCount +
                    org.failedAgentRunCount +
                    org.failedIntegrationEventCount;
                  return (
                    <tr key={org.id}>
                      <td>
                        <div className="qa-cell-title">{org.name}</div>
                        <div className="qa-cell-sub qa-mono">{org.slug}</div>
                      </td>
                      <td className="qa-mono qa-nowrap">
                        <span className={org.isSandbox ? "qa-tone-warn" : "qa-tone-ok"}>
                          {org.isSandbox ? "QA SANDBOX" : "CUSTOMER"}
                        </span>{" "}
                        · {org.active ? "ACTIVE" : "INACTIVE"}
                      </td>
                      <td className="qa-num">{org.memberCount}</td>
                      <td className="qa-num">{org.shipmentCount}</td>
                      <td className="qa-num">{org.connectorCount}</td>
                      <td className={`qa-num ${totalOrgFailures > 0 ? "qa-tone-crit" : "qa-tone-ok"}`}>
                        {totalOrgFailures}
                      </td>
                      <td className="qa-mono qa-nowrap">{formatUtcTimestamp(org.createdAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
