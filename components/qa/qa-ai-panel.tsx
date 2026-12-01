"use client";

import { useState } from "react";
import { Bot, CheckCircle2, Cpu, Play, Sparkles, XCircle } from "lucide-react";
import type { ExecutionMode } from "@/lib/qa/types";
import {
  formatMs,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
} from "./qa-client-types";
import { StepFixRecommendation } from "./qa-assurance-panel";

export function QaAiAgentsPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const [mode, setMode] = useState<ExecutionMode>("DETERMINISTIC");
  const [search, setSearch] = useState("");
  const [runningBatch, setRunningBatch] = useState(false);

  const filtered = data.agents.filter((a) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.domainName.toLowerCase().includes(q) ||
      a.department.toLowerCase().includes(q) ||
      a.assignedTools.some((t) => t.toLowerCase().includes(q))
    );
  });

  async function runSampleCoreAgents() {
    setRunningBatch(true);
    try {
      for (const ag of data.agents.slice(0, 4)) {
        await onRunTest(
          {
            action: "ai_agent",
            agentId: ag.id,
            sandboxId: activeSandboxId,
            executionMode: mode,
          },
          `Agent Eval — ${ag.name}`,
        );
      }
    } finally {
      setRunningBatch(false);
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Discovered LogisOps AI Agents ({data.agents.length} real agents)</h3>
            <p className="qa-muted">
              Dynamically read from <code>CORE_AGENTS</code> in <code>lib/agents/catalog.ts</code>. Hybrid evaluation runs deterministic backend tool, permission, and database assertions by default, with optional Live Gemini LLM execution.
            </p>
          </div>
          <div className="qa-toolbar-group">
            <label className="qa-inline-select">
              <span>Mode</span>
              <select
                className="ws-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as ExecutionMode)}
              >
                <option value="DETERMINISTIC">Deterministic (Backend Assertions)</option>
                <option value="LIVE_LLM">Live Gemini LLM + Assertions</option>
              </select>
            </label>
            <button
              type="button"
              className="ws-btn"
              disabled={busyAction !== null || runningBatch}
              onClick={runSampleCoreAgents}
            >
              <Play size={14} aria-hidden="true" />
              <span>{runningBatch ? "Evaluating..." : "Test Core 4 Agents"}</span>
            </button>
            <button
              type="button"
              className="ws-btn ws-btn-primary"
              disabled={busyAction !== null || runningBatch}
              onClick={() =>
                onRunTest(
                  {
                    action: "ai_multi_agent",
                    sandboxId: activeSandboxId,
                    executionMode: mode,
                  },
                  "Multi-Agent Delayed Shipment Recovery",
                )
              }
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>Run Multi-Agent Recovery Test</span>
            </button>
          </div>
        </div>

        <div className="qa-filter-bar">
          <label className="qa-search-field">
            <span className="visually-hidden">Filter AI agents</span>
            <input
              type="search"
              className="ws-input"
              placeholder="Filter by agent name, department, or assigned tool..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="qa-muted">
            Showing {filtered.length} of {data.agents.length} agents
          </span>
        </div>

        <div className="qa-table-wrap">
          <table className="qa-table">
            <thead>
              <tr>
                <th># / Agent</th>
                <th>Department &amp; Tools</th>
                <th>Permissions &amp; Dependencies</th>
                <th>Status</th>
                <th>Runs (Pass/Fail)</th>
                <th>Avg Time</th>
                <th>Tool Fail / Esc</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((ag) => (
                <tr key={ag.id}>
                  <td>
                    <div className="qa-cell-title">
                      {String(ag.number).padStart(2, "0")} · {ag.name}
                    </div>
                    <div className="qa-cell-sub">{ag.domainName}</div>
                  </td>
                  <td>
                    <div>{ag.department}</div>
                    <div className="qa-cell-sub qa-mono">
                      {ag.assignedTools.slice(0, 3).join(", ")}
                    </div>
                  </td>
                  <td>
                    <div className="qa-cell-sub">{ag.permissions.join(" · ")}</div>
                    <div className="qa-cell-sub">
                      Deps: {ag.dependencies.length > 0 ? ag.dependencies.join(", ") : "Standalone"}
                    </div>
                  </td>
                  <td>
                    <span className={`qa-status-label ${toneClassForStatus(ag.status)}`}>
                      {ag.status}
                    </span>
                  </td>
                  <td className="qa-num">
                    {ag.testsExecuted} ({ag.successfulExecutions}/{ag.failedExecutions})
                  </td>
                  <td className="qa-num">
                    {ag.testsExecuted > 0 ? formatMs(ag.avgExecutionMs) : "—"}
                  </td>
                  <td className="qa-num">
                    {ag.toolCallFailures} / {ag.escalationCount}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ws-btn"
                      disabled={busyAction !== null || runningBatch}
                      onClick={() =>
                        onRunTest(
                          {
                            action: "ai_agent",
                            agentId: ag.id,
                            sandboxId: activeSandboxId,
                            executionMode: mode,
                          },
                          `Agent Eval — ${ag.name}`,
                        )
                      }
                      aria-label={`Evaluate ${ag.name}`}
                    >
                      <Bot size={13} aria-hidden="true" />
                      <span>Evaluate</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function QaOrchestratorPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const [mode, setMode] = useState<ExecutionMode>("DETERMINISTIC");
  const orchRuns = data.executions.filter((e) => e.category === "AI_ORCHESTRATOR");
  const latest = orchRuns[0] ?? null;

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>AI Orchestrator — Task Decomposition &amp; Adversarial Stress Suite</h3>
            <p className="qa-muted">
              Evaluates complex multi-department instructions, unavailable specialist agents, conflicting reports, denied human approvals, tool timeouts, concurrent mutations, unauthorized actions, and strict anti-fabrication honesty.
            </p>
          </div>
          <div className="qa-toolbar-group">
            <label className="qa-inline-select">
              <span>Mode</span>
              <select
                className="ws-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as ExecutionMode)}
              >
                <option value="DETERMINISTIC">Deterministic Assertions</option>
                <option value="LIVE_LLM">Live Gemini Orchestrator</option>
              </select>
            </label>
            <button
              type="button"
              className="ws-btn ws-btn-primary"
              disabled={busyAction !== null}
              onClick={() =>
                onRunTest(
                  {
                    action: "ai_orchestrator",
                    sandboxId: activeSandboxId,
                    executionMode: mode,
                  },
                  "AI Orchestrator Stress Evaluation",
                )
              }
            >
              <Cpu size={14} aria-hidden="true" />
              <span>Run Orchestrator Evaluation</span>
            </button>
          </div>
        </div>

        {!latest ? (
          <div className="qa-empty">
            No AI Orchestrator evaluations executed yet. Launch the stress suite above to verify task decomposition, approval-gate obedience, and fault handling.
          </div>
        ) : (
          <div className="qa-stack-sm">
            <div className="qa-meta-row">
              <span className={`qa-status-label ${toneClassForStatus(latest.status)}`}>
                {latest.status}
              </span>
              <span>·</span>
              <span>
                {latest.passedSteps}/{latest.totalSteps} assertions passed
              </span>
              <span>·</span>
              <span>{formatMs(latest.durationMs)}</span>
              <span>·</span>
              <span>Mode: {latest.executionMode}</span>
              <span>·</span>
              <span>{formatShortTime(latest.completedAt ?? latest.startedAt)}</span>
            </div>
            <ol className="qa-step-list">
              {latest.steps.map((step) => (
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
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>
    </div>
  );
}
