"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Database,
  Gauge,
  MonitorCheck,
  Play,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import type { LoadTestProfileId, TestExecutionRecord, TestStepResultRecord } from "@/lib/qa/types";
import {
  formatMs,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";

export function StepFixRecommendation({ step }: { step: TestStepResultRecord }) {
  if (step.status !== "FAILED") return null;
  if (!step.recommendation && (!step.fixSteps || step.fixSteps.length === 0)) return null;

  return (
    <div className="qa-notice-row qa-notice-crit" style={{ marginTop: "0.5rem" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
        <Wrench size={14} className="qa-text-crit" aria-hidden="true" style={{ marginTop: "0.2rem", flexShrink: 0 }} />
        <div style={{ display: "grid", gap: "0.35rem", width: "100%" }}>
          {step.recommendation && (
            <div>
              <strong>Recommended Fix:</strong> {step.recommendation}
            </div>
          )}
          {step.fixSteps && step.fixSteps.length > 0 && (
            <ol style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "0.2rem" }}>
              {step.fixSteps.map((fs, i) => (
                <li key={i}>{fs}</li>
              ))}
            </ol>
          )}
          {step.likelyFiles && step.likelyFiles.length > 0 && (
            <div className="qa-cell-sub qa-mono">
              <strong>Inspect files:</strong> {step.likelyFiles.join(", ")}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StepEvidenceBlock({ run }: { run: TestExecutionRecord | null }) {
  if (!run) {
    return (
      <div className="qa-empty">
        No verification run recorded in this section yet. Launch the suite above to collect real evidence.
      </div>
    );
  }
  return (
    <div className="qa-stack-sm">
      <div className="qa-meta-row">
        <span className={`qa-status-label ${toneClassForStatus(run.status)}`}>{run.status}</span>
        <span>·</span>
        <span>
          {run.passedSteps}/{run.totalSteps} assertions passed
        </span>
        <span>·</span>
        <span>{formatMs(run.durationMs)}</span>
        <span>·</span>
        <span>{formatShortTime(run.completedAt ?? run.startedAt)}</span>
      </div>
      <p className="qa-muted">{run.summary}</p>
      <ol className="qa-step-list">
        {run.steps.map((step) => (
          <li key={step.id} className="qa-step-row">
            <div className="qa-step-head">
              <span className="qa-step-title">
                {step.status === "PASSED" ? (
                  <CheckCircle2 size={14} className="qa-text-ok" aria-hidden="true" />
                ) : (
                  <XCircle size={14} className="qa-text-crit" aria-hidden="true" />
                )}
                <strong>
                  {step.stepOrder}. {step.title}
                </strong>
                <span className="qa-cell-sub">({step.component})</span>
              </span>
              <span className="qa-num">{formatMs(step.durationMs)}</span>
            </div>
            <div className="qa-step-detail">
              <span>
                <strong>Expected:</strong> {step.expected}
              </span>
              <span>
                <strong>Actual:</strong> {step.actual}
              </span>
            </div>
            <StepFixRecommendation step={step} />
            {Object.keys(step.evidence || {}).length > 0 && (
              <pre className="qa-code-block">{JSON.stringify(step.evidence, null, 2)}</pre>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function QaSecurityPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const latest = data.executions.find((e) => e.category === "SECURITY") ?? null;

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Security, Multi-Tenant Isolation &amp; OWASP API Top 10 Audit</h3>
            <p className="qa-muted">
              Provisions an ephemeral Tenant B sandbox, probes all 14 operational entity tables from Tenant A to guarantee zero leakage, verifies department/branch RBAC, workspace tampering rejection, SSRF prevention, and rate-limiting, then cleanly purges Tenant B.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "security", sandboxId: activeSandboxId },
                "Security & 14-Entity Tenant Isolation Audit",
              )
            }
          >
            <ShieldAlert size={14} aria-hidden="true" />
            <span>Run Security &amp; Isolation Audit</span>
          </button>
        </div>

        <div className="qa-notice-row">
          <strong>Admin Access Posture:</strong> {data.admin.accessNote}
        </div>

        <StepEvidenceBlock run={latest} />
      </section>
    </div>
  );
}

export function QaPerformancePanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const [profile, setProfile] = useState<LoadTestProfileId>("normal");
  const [customConcurrency, setCustomConcurrency] = useState(6);
  const [customIterations, setCustomIterations] = useState(24);
  const latest = data.executions.find((e) => e.category === "PERFORMANCE") ?? null;
  const metrics = (latest?.metrics ?? {}) as Record<string, number | string | undefined>;

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Performance, Concurrency &amp; Load Testing</h3>
            <p className="qa-muted">
              Executes bounded concurrent read/write benchmarks against your isolated sandbox with real p50/p95/p99 latency, throughput (ops/sec), error rate, and Node.js heap memory delta telemetry.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                {
                  action: "performance",
                  loadProfileId: profile,
                  customConcurrency,
                  customIterations,
                  sandboxId: activeSandboxId,
                },
                `Load Benchmark (${profile.toUpperCase()})`,
              )
            }
          >
            <Gauge size={14} aria-hidden="true" />
            <span>Run Load Test ({profile.toUpperCase()})</span>
          </button>
        </div>

        <div className="qa-cards-grid qa-cards-compact">
          {data.catalogs.loadProfiles.map((lp) => (
            <button
              key={lp.id}
              type="button"
              className={`qa-profile-card ${profile === lp.id ? "qa-profile-active" : ""}`}
              onClick={() => {
                setProfile(lp.id);
                setCustomConcurrency(lp.concurrency);
                setCustomIterations(lp.iterations);
              }}
            >
              <div className="qa-card-head">
                <strong>{lp.label}</strong>
                <span className="qa-mono">
                  {lp.concurrency}c × {lp.iterations}
                </span>
              </div>
              <p className="qa-muted">{lp.description}</p>
            </button>
          ))}
        </div>

        <div className="qa-form-grid qa-form-inline-grid">
          <label className="qa-field">
            <span>Concurrency (1–25 safe bound)</span>
            <input
              type="number"
              min={1}
              max={25}
              className="ws-input"
              value={customConcurrency}
              onChange={(e) => setCustomConcurrency(Number(e.target.value))}
            />
          </label>
          <label className="qa-field">
            <span>Total Operations (4–200 safe bound)</span>
            <input
              type="number"
              min={4}
              max={200}
              className="ws-input"
              value={customIterations}
              onChange={(e) => setCustomIterations(Number(e.target.value))}
            />
          </label>
        </div>

        {latest && (
          <div className="qa-kpi-grid">
            <article className="qa-kpi-card">
              <span className="qa-kpi-label">p50 / p95 / p99 Latency</span>
              <strong className="qa-kpi-value qa-kpi-value-sm">
                {formatMs(Number(metrics.p50Ms ?? 0))} / {formatMs(Number(metrics.p95Ms ?? 0))} /{" "}
                {formatMs(Number(metrics.p99Ms ?? 0))}
              </strong>
              <span className="qa-kpi-sub">Measured per operation in isolated sandbox</span>
            </article>
            <article className="qa-kpi-card">
              <span className="qa-kpi-label">Throughput</span>
              <strong className="qa-kpi-value qa-kpi-value-sm">
                {metrics.opsPerSec ?? "—"} ops/s
              </strong>
              <span className="qa-kpi-sub">Total {metrics.completedOps ?? 0} operations</span>
            </article>
            <article className="qa-kpi-card">
              <span className="qa-kpi-label">Error Rate</span>
              <strong className="qa-kpi-value qa-kpi-value-sm">
                {metrics.errorRatePct ?? 0}%
              </strong>
              <span className="qa-kpi-sub">Concurrency: {metrics.concurrency ?? "—"}</span>
            </article>
            <article className="qa-kpi-card">
              <span className="qa-kpi-label">Heap Memory Delta</span>
              <strong className="qa-kpi-value qa-kpi-value-sm">
                {metrics.heapStartMb !== undefined && metrics.heapEndMb !== undefined
                  ? `${(Number(metrics.heapEndMb) - Number(metrics.heapStartMb)).toFixed(1)} MB`
                  : "—"}
              </strong>
              <span className="qa-kpi-sub">
                {metrics.heapStartMb ?? 0} MB → {metrics.heapEndMb ?? 0} MB
              </span>
            </article>
          </div>
        )}

        <StepEvidenceBlock run={latest} />
      </section>
    </div>
  );
}

export function QaDatabasePanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const latest = data.executions.find((e) => e.category === "DATABASE_INTEGRITY") ?? null;

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Database Integrity, Foreign Keys &amp; Transaction Rollback Audit</h3>
            <p className="qa-muted">
              Validates unique shipment/order references, strict state-machine values, zero orphaned child rows (legs, quotes, exceptions, approvals, tracking events), audit coverage, and clean rollback on forced transaction failure.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest(
                { action: "database", sandboxId: activeSandboxId },
                "Database Integrity & Rollback Audit",
              )
            }
          >
            <Database size={14} aria-hidden="true" />
            <span>Run Database Integrity Audit</span>
          </button>
        </div>

        <StepEvidenceBlock run={latest} />
      </section>
    </div>
  );
}

export function QaBrowserUxPanel({
  data,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const latest = data.executions.find((e) => e.category === "BROWSER_UX") ?? null;

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Full-Site Browser, Authenticated Routes, APIs &amp; Assets Audit</h3>
            <p className="qa-muted">
              Verifies public pages, unauthenticated redirects, all 26 authenticated workspace pages, 13 core GET APIs, Platform Owner 403 boundaries, and static brand logo/hero assets using an ephemeral auto-purged sandbox user.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null}
            onClick={() =>
              onRunTest({ action: "browser_ux" }, "Full-Site Browser, Routes & APIs Audit")
            }
          >
            <MonitorCheck size={14} aria-hidden="true" />
            <span>Run Full-Site Browser Audit</span>
          </button>
        </div>

        <StepEvidenceBlock run={latest} />
      </section>
    </div>
  );
}
