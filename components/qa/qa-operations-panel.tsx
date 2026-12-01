"use client";

import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Play, Truck, XCircle } from "lucide-react";
import type { LogisticsOperationScenarioId } from "@/lib/qa/types";
import {
  formatMs,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";
import { StepFixRecommendation } from "./qa-assurance-panel";

export function QaOperationsPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);

  const opsExecutions = data.executions.filter((e) => e.category === "LOGISTICS_OPERATIONS");

  async function runAllScenarios() {
    setRunningAll(true);
    try {
      for (const scn of data.catalogs.operationScenarios) {
        await onRunTest(
          {
            action: "operations",
            operationScenarioId: scn.id,
            sandboxId: activeSandboxId,
          },
          `${scn.code} — ${scn.title}`,
        );
      }
    } finally {
      setRunningAll(false);
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>End-to-End Logistics Operations Scenarios (A – G)</h3>
            <p className="qa-muted">
              Executes real order ingestion, multi-factor route planning, conveyance matching, inventory allocation, exception escalation, customs clearance, and concurrent multi-customer workflows inside your selected sandbox.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            disabled={busyAction !== null || runningAll}
            onClick={runAllScenarios}
          >
            <Play size={14} aria-hidden="true" />
            <span>{runningAll ? "Running Scenarios A–G..." : "Run All 7 Scenarios"}</span>
          </button>
        </div>

        <div className="qa-cards-grid">
          {data.catalogs.operationScenarios.map((scn) => {
            const latest = opsExecutions.find((e) => e.suiteKey === `operations:${scn.id}`);
            return (
              <article key={scn.id} className="qa-card">
                <div className="qa-card-head">
                  <span className="qa-card-code">{scn.code}</span>
                  <span
                    className={`qa-status-label ${toneClassForStatus(latest?.status ?? "NOT_TESTED")}`}
                  >
                    {latest?.status ?? "NOT TESTED"}
                  </span>
                </div>
                <h4>{scn.title}</h4>
                <p className="qa-muted">{scn.summary}</p>
                {latest ? (
                  <div className="qa-meta-row">
                    <span>
                      {latest.passedSteps}/{latest.totalSteps} stages passed
                    </span>
                    <span>·</span>
                    <span>{formatMs(latest.durationMs)}</span>
                    <span>·</span>
                    <span>{formatShortTime(latest.completedAt ?? latest.startedAt)}</span>
                  </div>
                ) : (
                  <div className="qa-meta-row">
                    <span>No runs yet</span>
                  </div>
                )}
                <button
                  type="button"
                  className="ws-btn qa-card-cta"
                  disabled={busyAction !== null || runningAll}
                  onClick={() =>
                    onRunTest(
                      {
                        action: "operations",
                        operationScenarioId: scn.id as LogisticsOperationScenarioId,
                        sandboxId: activeSandboxId,
                      },
                      `${scn.code} — ${scn.title}`,
                    )
                  }
                >
                  <Truck size={14} aria-hidden="true" />
                  <span>Execute {scn.code}</span>
                </button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Operations Execution Trace &amp; Stage Evidence ({opsExecutions.length})</h3>
            <p className="qa-muted">
              Expand any execution to inspect stage-by-stage database records, shipment references, and reconciliation telemetry.
            </p>
          </div>
        </div>

        {opsExecutions.length === 0 ? (
          <div className="qa-empty">
            Execute any scenario A–G above to inspect live stage-by-stage operational traces.
          </div>
        ) : (
          <div className="qa-trace-list">
            {opsExecutions.slice(0, 12).map((run) => {
              const isOpen = expandedRunId === run.id;
              return (
                <article key={run.id} className="qa-trace-item">
                  <button
                    type="button"
                    className="qa-trace-trigger"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedRunId(isOpen ? null : run.id)}
                  >
                    <span className="qa-trace-left">
                      {isOpen ? (
                        <ChevronDown size={15} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={15} aria-hidden="true" />
                      )}
                      <strong>{run.title}</strong>
                      <span className="qa-cell-sub">{run.sandboxName}</span>
                    </span>
                    <span className="qa-trace-right">
                      <span className={`qa-status-label ${toneClassForStatus(run.status)}`}>
                        {run.status}
                      </span>
                      <span className="qa-num">
                        {run.passedSteps}/{run.totalSteps}
                      </span>
                      <span className="qa-num">{formatMs(run.durationMs)}</span>
                    </span>
                  </button>
                  {isOpen && (
                    <div className="qa-trace-body">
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
                              <pre className="qa-code-block">
                                {JSON.stringify(step.evidence, null, 2)}
                              </pre>
                            )}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
