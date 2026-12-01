"use client";

import {
  Activity,
  AlertTriangle,
  Bot,
  Building2,
  CheckCircle2,
  Database,
  Play,
  ShieldAlert,
  ShieldCheck,
  Truck,
  XCircle,
} from "lucide-react";
import {
  formatMs,
  formatPct,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";

export function QaOverviewPanel({
  data,
  activeSandboxId,
  busyAction,
  onSelectSection,
  onRunTest,
}: QaPanelSharedProps) {
  const { summary, readiness, executions, businesses, bugs } = data;
  const recentRuns = executions.slice(0, 6);
  const openBugs = bugs.filter((b) => b.status !== "RESOLVED");

  return (
    <div className="qa-stack">
      {/* Honest status banner */}
      <section className={`qa-verdict-banner ${toneClassForStatus(readiness.verdict)}`}>
        <div className="qa-verdict-main">
          <div className="qa-eyebrow">Live Production Readiness Verdict</div>
          <h2 className="qa-verdict-title">{readiness.verdictLabel}</h2>
          <p className="qa-verdict-copy">{readiness.explanation}</p>
        </div>
        <div className="qa-verdict-actions">
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "full_site_audit", sandboxId: activeSandboxId },
                "Complete Site Production QA Audit (All Pillars)",
              )
            }
          >
            <Play size={15} aria-hidden="true" />
            <span>Run Complete Site QA Audit</span>
          </button>
          <button
            type="button"
            className="ws-btn"
            onClick={() => onSelectSection("readiness")}
          >
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Inspect Readiness Report</span>
          </button>
        </div>
      </section>

      {/* Primary KPI Grid — zero fabricated figures */}
      <section aria-label="Verification metrics">
        <div className="qa-kpi-grid">
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Total Executed</span>
            <strong className="qa-kpi-value">{summary.totalExecuted}</strong>
            <span className="qa-kpi-sub">
              {summary.notYetExecuted} library scenarios untested · {summary.running} running
            </span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Passed / Failed / Blocked</span>
            <strong className="qa-kpi-value">
              <span className="qa-text-ok">{summary.passed}</span>
              {" / "}
              <span className="qa-text-crit">{summary.failed}</span>
              {" / "}
              <span className="qa-text-warn">{summary.blocked}</span>
            </strong>
            <span className="qa-kpi-sub">
              {summary.totalExecuted === 0
                ? "Run a verification suite to record real outcomes"
                : `${Math.round((summary.passed / summary.totalExecuted) * 100)}% execution pass rate`}
            </span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Open Critical / High Issues</span>
            <strong className="qa-kpi-value">
              <span className={summary.criticalIssues > 0 ? "qa-text-crit" : ""}>
                {summary.criticalIssues}
              </span>
              {" / "}
              <span className={summary.highPriorityIssues > 0 ? "qa-text-warn" : ""}>
                {summary.highPriorityIssues}
              </span>
            </strong>
            <span className="qa-kpi-sub">
              {summary.securityVulnerabilities} open security findings · {openBugs.length} open total
            </span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Active Isolated Sandboxes</span>
            <strong className="qa-kpi-value">{summary.activeSandboxes}</strong>
            <span className="qa-kpi-sub">
              {businesses.length} provisioned total · strict sim-sandbox-qa-* isolation
            </span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">AI Agent Pass Rate</span>
            <strong className="qa-kpi-value">{formatPct(summary.aiAgentPassRate)}</strong>
            <span className="qa-kpi-sub">{data.agents.length} real LogisOps agents discovered</span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Integration Reliability</span>
            <strong className="qa-kpi-value">
              {formatPct(summary.integrationReliabilityRate)}
            </strong>
            <span className="qa-kpi-sub">
              Avg mock gateway latency {formatMs(summary.avgApiLatencyMs)}
            </span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Workflow Automation Rate</span>
            <strong className="qa-kpi-value">{formatPct(summary.workflowSuccessRate)}</strong>
            <span className="qa-kpi-sub">Event-driven triggers & multi-event bursts</span>
          </article>
          <article className="qa-kpi-card">
            <span className="qa-kpi-label">Latest Verification Run</span>
            <strong className="qa-kpi-value qa-kpi-value-sm">
              {formatShortTime(summary.latestExecutionAt)}
            </strong>
            <span className="qa-kpi-sub qa-truncate">
              {summary.latestExecutionTitle || "No executions recorded yet"}
            </span>
          </article>
        </div>
      </section>

      {/* Quick Launch Operations */}
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Quick Verification Launchers</h3>
            <p className="qa-muted">
              Every action runs against real LogisOps application services inside an isolated sandbox workspace.
            </p>
          </div>
        </div>
        <div className="qa-quick-grid">
          <button
            type="button"
            className="qa-quick-btn"
            onClick={() => onSelectSection("business")}
          >
            <Building2 size={16} aria-hidden="true" />
            <div>
              <strong>Provision Simulated Business</strong>
              <span>8 industry templates (A–H) or custom enterprise configurator</span>
            </div>
          </button>
          <button
            type="button"
            className="qa-quick-btn"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                {
                  action: "operations",
                  operationScenarioId: "scenario_a_delivery",
                  sandboxId: activeSandboxId,
                },
                "Scenario A — End-to-End Delivery",
              )
            }
          >
            <Truck size={16} aria-hidden="true" />
            <div>
              <strong>Run End-to-End Delivery Scenario</strong>
              <span>Order intake → route plan → allocation → POD → cost check</span>
            </div>
          </button>
          <button
            type="button"
            className="qa-quick-btn"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "security", sandboxId: activeSandboxId },
                "Security & 14-Entity Tenant Isolation Audit",
              )
            }
          >
            <ShieldAlert size={16} aria-hidden="true" />
            <div>
              <strong>Run Security & Isolation Audit</strong>
              <span>14-entity cross-tenant probe + OWASP API Top 10 checks</span>
            </div>
          </button>
          <button
            type="button"
            className="qa-quick-btn"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                {
                  action: "ai_orchestrator",
                  sandboxId: activeSandboxId,
                  executionMode: "DETERMINISTIC",
                },
                "AI Orchestrator Stress Suite",
              )
            }
          >
            <Bot size={16} aria-hidden="true" />
            <div>
              <strong>Run AI Orchestrator Evaluation</strong>
              <span>Decomposition, approval gates, conflict & adversarial checks</span>
            </div>
          </button>
          <button
            type="button"
            className="qa-quick-btn"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "database", sandboxId: activeSandboxId },
                "Database Integrity & Rollback Audit",
              )
            }
          >
            <Database size={16} aria-hidden="true" />
            <div>
              <strong>Verify Database Integrity</strong>
              <span>Referential keys, orphans, state transitions & rollback</span>
            </div>
          </button>
          <button
            type="button"
            className="qa-quick-btn"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "regression", sandboxId: activeSandboxId },
                `Full ${data.catalogs.regressionSuites.length}-Module Regression Suite`,
              )
            }
          >
            <Play size={16} aria-hidden="true" />
            <div>
              <strong>Run Full {data.catalogs.regressionSuites.length}-Module Regression Suite</strong>
              <span>Includes Support Channels, Voice Agent, Docs, BI/Tactics &amp; Live Routes</span>
            </div>
          </button>
        </div>
      </section>

      {/* Recent Executions Table */}
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Recent Test Executions</h3>
            <p className="qa-muted">Live execution log persisted to QA storage.</p>
          </div>
          <button
            type="button"
            className="ws-btn"
            onClick={() => onSelectSection("history")}
          >
            <Activity size={14} aria-hidden="true" />
            <span>View Full History ({executions.length})</span>
          </button>
        </div>

        {recentRuns.length === 0 ? (
          <div className="qa-empty">
            No test executions have been run yet. Launch any verification suite above or provision a simulated business to begin.
          </div>
        ) : (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Execution</th>
                  <th>Category</th>
                  <th>Sandbox</th>
                  <th>Status</th>
                  <th>Assertions</th>
                  <th>Duration</th>
                  <th>Executed</th>
                </tr>
              </thead>
              <tbody>
                {recentRuns.map((run) => (
                  <tr key={run.id}>
                    <td>
                      <div className="qa-cell-title">{run.title}</div>
                      <div className="qa-cell-sub">{run.id} · {run.executionMode}</div>
                    </td>
                    <td className="qa-mono">{run.category}</td>
                    <td>{run.sandboxName || "Platform Global"}</td>
                    <td>
                      <span className={`qa-status-label ${toneClassForStatus(run.status)}`}>
                        {run.status}
                      </span>
                    </td>
                    <td className="qa-num">
                      {run.passedSteps}/{run.totalSteps}
                    </td>
                    <td className="qa-num">{formatMs(run.durationMs)}</td>
                    <td className="qa-nowrap">{formatShortTime(run.startedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export function QaReadinessPanel({
  data,
  activeSandboxId,
  busyAction,
  onSelectSection,
  onRunTest,
}: QaPanelSharedProps) {
  const { readiness } = data;

  return (
    <div className="qa-stack">
      <section className={`qa-verdict-banner ${toneClassForStatus(readiness.verdict)}`}>
        <div className="qa-verdict-main">
          <div className="qa-eyebrow">Official Release Gate Verdict</div>
          <h2 className="qa-verdict-title">{readiness.verdictLabel}</h2>
          <p className="qa-verdict-copy">{readiness.explanation}</p>
          <div className="qa-meta-row">
            <span>Evaluated {formatShortTime(readiness.evaluatedAt)}</span>
            <span>·</span>
            <span>{readiness.testedCount} Tested</span>
            <span>·</span>
            <span>{readiness.partialCount} Partial</span>
            <span>·</span>
            <span>{readiness.untestedCount} Untested</span>
          </div>
        </div>
        <div className="qa-verdict-actions">
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "full_site_audit", sandboxId: activeSandboxId },
                "Complete Site Production QA Audit (All 14 Dimensions)",
              )
            }
          >
            <Play size={14} aria-hidden="true" />
            <span>Run Full Site Verification</span>
          </button>
        </div>
      </section>

      {readiness.blockingFailures.length > 0 && (
        <section className="qa-panel qa-panel-crit">
          <div className="qa-panel-head">
            <div>
              <h3 className="qa-text-crit">
                Hard Blocking Gates Triggered ({readiness.blockingFailures.length})
              </h3>
              <p className="qa-muted">
                Production deployment is automatically blocked until every hard gate below passes and open critical bugs are verified via retest.
              </p>
            </div>
            <button
              type="button"
              className="ws-btn"
              onClick={() => onSelectSection("bugs")}
            >
              <AlertTriangle size={14} aria-hidden="true" />
              <span>Open Bug Queue</span>
            </button>
          </div>
          <ul className="qa-blocker-list">
            {readiness.blockingFailures.map((bf, idx) => (
              <li key={`${bf.dimension}-${idx}`}>
                <XCircle size={15} className="qa-text-crit" aria-hidden="true" />
                <div>
                  <div>
                    <strong>{bf.dimension}</strong> — {bf.reason}
                    {bf.bugId ? <span className="qa-mono"> ({bf.bugId})</span> : null}
                  </div>
                  {bf.recommendation ? (
                    <div className="qa-muted" style={{ marginTop: "0.2rem" }}>
                      <strong>Recommended Fix:</strong> {bf.recommendation}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>14-Dimension Production Readiness Matrix</h3>
            <p className="qa-muted">
              Every dimension explicitly reports whether it is Tested, Partial (missing external credentials or backend ledger modules), or Untested.
            </p>
          </div>
        </div>

        <div className="qa-table-wrap">
          <table className="qa-table">
            <thead>
              <tr>
                <th>Dimension</th>
                <th>Coverage</th>
                <th>Status</th>
                <th>Runs (Pass / Fail)</th>
                <th>Evidence &amp; Honest Notes</th>
              </tr>
            </thead>
            <tbody>
              {readiness.dimensions.map((dim) => (
                <tr key={dim.key}>
                  <td>
                    <div className="qa-cell-title">{dim.label}</div>
                    {dim.blocking ? (
                      <div className="qa-cell-sub qa-text-crit">Blocking Gate Failure</div>
                    ) : null}
                  </td>
                  <td className="qa-mono">{dim.coverage}</td>
                  <td>
                    <span className={`qa-status-label ${toneClassForStatus(dim.status)}`}>
                      {dim.status === "PASS" ? (
                        <CheckCircle2 size={13} aria-hidden="true" />
                      ) : dim.status === "FAIL" ? (
                        <XCircle size={13} aria-hidden="true" />
                      ) : (
                        <AlertTriangle size={13} aria-hidden="true" />
                      )}
                      <span>{dim.status}</span>
                    </span>
                  </td>
                  <td className="qa-num">
                    {dim.passedRuns} / {dim.failedRuns}
                  </td>
                  <td>{dim.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
