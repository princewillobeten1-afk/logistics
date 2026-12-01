"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  Layers,
  Play,
  Plus,
  RotateCcw,
  StopCircle,
  Trash2,
  XCircle,
} from "lucide-react";
import type {
  BugReportRecord,
  BugSeverity,
  BugStatus,
  RegressionSuiteId,
  TestCategory,
  TestScenarioRecord,
} from "@/lib/qa/types";
import {
  formatMs,
  formatShortTime,
  toneClassForStatus,
  type QaPanelSharedProps,
  type QaRunRequest,
} from "./qa-client-types";
import { StepFixRecommendation } from "./qa-assurance-panel";

export function QaRegressionPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
}: QaPanelSharedProps) {
  const [selected, setSelected] = useState<RegressionSuiteId[]>(
    data.catalogs.regressionSuites.map((s) => s.id),
  );

  const regRuns = data.executions.filter((e) => e.category === "REGRESSION");
  const latest = regRuns[0] ?? null;
  const previous = regRuns[1] ?? null;

  function toggleSuite(id: RegressionSuiteId) {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  // Compute real diff against previous regression run
  const prevStepStatus = new Map<string, string>();
  if (previous) {
    for (const st of previous.steps) {
      prevStepStatus.set(st.component, st.status);
    }
  }
  const newRegressions =
    latest && previous
      ? latest.steps.filter(
          (st) => st.status === "FAILED" && prevStepStatus.get(st.component) === "PASSED",
        )
      : [];

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Automated {data.catalogs.regressionSuites.length}-Module Regression Suite</h3>
            <p className="qa-muted">
              Select specific core LogisOps modules or execute the full {data.catalogs.regressionSuites.length}-module regression sweep (including Telegram/Web Chat Support, Voice Agent, Documents, BI &amp; 7-Tactics, and Full-Site Routes). Compares against the previous run to highlight newly introduced regressions.
            </p>
          </div>
          <div className="qa-toolbar-group">
            <button
              type="button"
              className="ws-btn"
              onClick={() => setSelected(data.catalogs.regressionSuites.map((s) => s.id))}
            >
              Select All {data.catalogs.regressionSuites.length}
            </button>
            <button
              type="button"
              className="ws-btn ws-btn-primary"
              disabled={busyAction !== null || selected.length === 0}
              onClick={() =>
                onRunTest(
                  {
                    action: "regression",
                    regressionSuites: selected,
                    sandboxId: activeSandboxId,
                    triggerType: "REGRESSION",
                  },
                  `Regression Suite (${selected.length} modules)`,
                )
              }
            >
              <Play size={14} aria-hidden="true" />
              <span>Run Selected ({selected.length})</span>
            </button>
          </div>
        </div>

        <div className="qa-check-grid">
          {data.catalogs.regressionSuites.map((suite) => (
            <label key={suite.id} className="qa-check-card">
              <input
                type="checkbox"
                checked={selected.includes(suite.id)}
                onChange={() => toggleSuite(suite.id)}
              />
              <span>{suite.label}</span>
            </label>
          ))}
        </div>

        {latest && previous && (
          <div
            className={`qa-notice-row ${newRegressions.length > 0 ? "qa-notice-crit" : "qa-notice-ok"}`}
          >
            <strong>Run-over-Run Diff ({previous.id} → {latest.id}):</strong>{" "}
            {newRegressions.length > 0
              ? `${newRegressions.length} newly introduced regression(s): ${newRegressions.map((r) => r.component).join(", ")}`
              : `0 newly introduced regressions (${latest.passedSteps}/${latest.totalSteps} modules passed vs ${previous.passedSteps}/${previous.totalSteps} previously).`}
          </div>
        )}

        {latest && (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Module</th>
                  <th>Status</th>
                  <th>Previous Run</th>
                  <th>Duration</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {latest.steps.map((st) => {
                  const prev = prevStepStatus.get(st.component);
                  return (
                    <tr key={st.id}>
                      <td className="qa-cell-title">{st.component}</td>
                      <td>
                        <span className={`qa-status-label ${toneClassForStatus(st.status)}`}>
                          {st.status}
                        </span>
                      </td>
                      <td className="qa-mono">{prev ?? "—"}</td>
                      <td className="qa-num">{formatMs(st.durationMs)}</td>
                      <td>
                        <div>{st.actual}</div>
                        <StepFixRecommendation step={st} />
                      </td>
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

const ACTION_OPTIONS = [
  { value: "operations:scenario_a_delivery", label: "Operations — Scenario A (Delivery)" },
  { value: "operations:scenario_b_breakdown", label: "Operations — Scenario B (Breakdown)" },
  { value: "operations:scenario_c_shortage", label: "Operations — Scenario C (Shortage)" },
  { value: "operations:scenario_d_delay", label: "Operations — Scenario D (Delay)" },
  { value: "operations:scenario_e_carrier_failure", label: "Operations — Scenario E (Carrier Failure)" },
  { value: "operations:scenario_f_international_freight", label: "Operations — Scenario F (International)" },
  { value: "operations:scenario_g_concurrent_ops", label: "Operations — Scenario G (Concurrent)" },
  { value: "ai:multi_agent_recovery", label: "AI — Multi-Agent Recovery Plan" },
  { value: "orchestrator:full_evaluation", label: "AI Orchestrator — Fault Stress Suite" },
  { value: "api:carrier-gateway", label: "API Integration — Carrier Fault Matrix" },
  { value: "workflow:new_order_received", label: "Workflow — New Order Trigger" },
  { value: "workflow:simultaneous_multi_event", label: "Workflow — Simultaneous Burst" },
  { value: "security:full_audit", label: "Security — 14-Entity Tenant Isolation" },
  { value: "performance:normal", label: "Performance — Normal Load Profile" },
  { value: "database:full_integrity", label: "Database — Integrity & Rollback" },
  { value: "browser:ux_audit", label: "Browser — Full-Site Routes, APIs & Assets" },
  { value: "regression:customer_support_channels", label: "Customer Support — Telegram & Web Chat Memory + Booking Gate" },
  { value: "regression:voice_agent", label: "Voice Agent — Policy Gates, Twilio HMAC & Privacy" },
  { value: "regression:returns_documents", label: "Documents — Tenant Storage & Path Traversal Guard" },
  { value: "regression:tactics_intelligence", label: "BI Intelligence & 7-Tactics Engine" },
];

export function QaScenariosPanel({
  data,
  activeSandboxId,
  busyAction,
  onRunTest,
  onRefresh,
  onNotify,
}: QaPanelSharedProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<TestCategory>("CUSTOM_SCENARIO");
  const [suiteGroup, setSuiteGroup] = useState("Custom QA Suite");
  const [actionKey, setActionKey] = useState("operations:scenario_a_delivery");
  const [initialConditions, setInitialConditions] = useState("Active isolated sandbox");
  const [expectedOutcome, setExpectedOutcome] = useState("All assertions pass cleanly.");
  const [assertionsText, setAssertionsText] = useState(
    "Order created cleanly\nShipment reaches target state",
  );
  const [saving, setSaving] = useState(false);

  function openCreate() {
    setEditingId(null);
    setName("");
    setDescription("");
    setCategory("CUSTOM_SCENARIO");
    setSuiteGroup("Custom QA Suite");
    setActionKey("operations:scenario_a_delivery");
    setInitialConditions("Active isolated sandbox");
    setExpectedOutcome("All assertions pass cleanly.");
    setAssertionsText("Order created cleanly\nShipment reaches target state");
    setShowForm(true);
  }

  function openEdit(scn: TestScenarioRecord) {
    setEditingId(scn.id);
    setName(scn.name);
    setDescription(scn.description);
    setCategory(scn.category);
    setSuiteGroup(scn.suiteGroup);
    setActionKey(scn.actionKey);
    setInitialConditions(scn.initialConditions);
    setExpectedOutcome(scn.expectedOutcome);
    setAssertionsText(scn.assertions.join("\n"));
    setShowForm(true);
  }

  async function saveScenario(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 3) {
      onNotify("error", "Scenario name must be at least 3 characters.");
      return;
    }
    setSaving(true);
    try {
      const url = editingId ? `/api/qa/scenarios/${editingId}` : "/api/qa/scenarios";
      const method = editingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim(),
          category,
          suiteGroup: suiteGroup.trim(),
          actionKey,
          initialConditions: initialConditions.trim(),
          expectedOutcome: expectedOutcome.trim(),
          assertions: assertionsText,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to save scenario.");
      onNotify("ok", editingId ? `Updated "${name.trim()}".` : `Created "${name.trim()}".`);
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function duplicateScenario(scn: TestScenarioRecord) {
    try {
      const res = await fetch(`/api/qa/scenarios/${scn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operation: "duplicate" }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to duplicate scenario.");
      onNotify("ok", `Duplicated "${scn.name}".`);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    }
  }

  async function deleteScenario(scn: TestScenarioRecord) {
    try {
      const res = await fetch(`/api/qa/scenarios/${scn.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to delete scenario.");
      onNotify("ok", `Deleted "${scn.name}".`);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Reusable Test Scenarios Library ({data.scenarios.length})</h3>
            <p className="qa-muted">
              Create, edit, duplicate, organize, and run executable verification scenarios. Built-in scenarios start cleanly at NOT_TESTED until executed.
            </p>
          </div>
          <button
            type="button"
            className="ws-btn ws-btn-primary"
            onClick={showForm ? () => setShowForm(false) : openCreate}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{showForm ? "Close Editor" : "Create Scenario"}</span>
          </button>
        </div>

        {showForm && (
          <form className="qa-form-box" onSubmit={saveScenario}>
            <h4>{editingId ? "Edit Test Scenario" : "New Reusable Test Scenario"}</h4>
            <div className="qa-form-grid">
              <label className="qa-field">
                <span>Scenario Name</span>
                <input
                  className="ws-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <label className="qa-field">
                <span>Suite Group</span>
                <input
                  className="ws-input"
                  value={suiteGroup}
                  onChange={(e) => setSuiteGroup(e.target.value)}
                />
              </label>
              <label className="qa-field">
                <span>Executable Runner Mapping</span>
                <select
                  className="ws-select"
                  value={actionKey}
                  onChange={(e) => setActionKey(e.target.value)}
                >
                  {ACTION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="qa-field">
                <span>Initial Conditions</span>
                <input
                  className="ws-input"
                  value={initialConditions}
                  onChange={(e) => setInitialConditions(e.target.value)}
                />
              </label>
              <label className="qa-field qa-field-span">
                <span>Description</span>
                <textarea
                  rows={2}
                  className="ws-input"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </label>
              <label className="qa-field">
                <span>Expected Outcome</span>
                <input
                  className="ws-input"
                  value={expectedOutcome}
                  onChange={(e) => setExpectedOutcome(e.target.value)}
                />
              </label>
              <label className="qa-field">
                <span>Assertions (one per line)</span>
                <textarea
                  rows={2}
                  className="ws-input"
                  value={assertionsText}
                  onChange={(e) => setAssertionsText(e.target.value)}
                />
              </label>
            </div>
            <div className="qa-form-actions">
              <button type="submit" className="ws-btn ws-btn-primary" disabled={saving}>
                <Layers size={14} aria-hidden="true" />
                <span>{saving ? "Saving..." : editingId ? "Save Changes" : "Create Scenario"}</span>
              </button>
              <button type="button" className="ws-btn" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="qa-table-wrap">
          <table className="qa-table">
            <thead>
              <tr>
                <th>Scenario &amp; Suite</th>
                <th>Runner Mapping</th>
                <th>Last Status</th>
                <th>Last Run</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {data.scenarios.map((scn) => (
                <tr key={scn.id}>
                  <td>
                    <div className="qa-cell-title">{scn.name}</div>
                    <div className="qa-cell-sub">
                      {scn.suiteGroup} · {scn.description}
                    </div>
                  </td>
                  <td className="qa-mono">{scn.actionKey}</td>
                  <td>
                    <span className={`qa-status-label ${toneClassForStatus(scn.lastStatus)}`}>
                      {scn.lastStatus.replaceAll("_", " ")}
                    </span>
                  </td>
                  <td className="qa-nowrap">{formatShortTime(scn.lastExecutedAt)}</td>
                  <td>
                    <div className="qa-row-actions">
                      <button
                        type="button"
                        className="ws-btn ws-btn-primary"
                        disabled={busyAction !== null}
                        onClick={() =>
                          onRunTest(
                            {
                              action: "scenario",
                              scenarioId: scn.id,
                              sandboxId: activeSandboxId,
                            },
                            scn.name,
                          )
                        }
                        aria-label={`Run ${scn.name}`}
                      >
                        <Play size={13} aria-hidden="true" />
                        <span>Run</span>
                      </button>
                      <button
                        type="button"
                        className="ws-btn"
                        onClick={() => openEdit(scn)}
                        aria-label={`Edit ${scn.name}`}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="ws-btn"
                        onClick={() => duplicateScenario(scn)}
                        aria-label={`Duplicate ${scn.name}`}
                      >
                        <Copy size={13} aria-hidden="true" />
                      </button>
                      {!scn.isBuiltIn && (
                        <button
                          type="button"
                          className="ws-btn qa-btn-danger"
                          onClick={() => deleteScenario(scn)}
                          aria-label={`Delete ${scn.name}`}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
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

export function QaHistoryPanel({
  data,
  busyAction,
  onRunTest,
  onRefresh,
  onNotify,
}: QaPanelSharedProps) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = data.executions.filter((e) => {
    if (statusFilter !== "ALL" && e.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      e.title.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      e.category.toLowerCase().includes(q) ||
      (e.sandboxName ?? "").toLowerCase().includes(q)
    );
  });

  async function cancelRun(id: string) {
    try {
      const res = await fetch(`/api/qa/executions/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Failed to cancel execution.");
      onNotify("info", `Cancelled execution ${id}.`);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Test Execution History ({data.executions.length})</h3>
            <p className="qa-muted">
              Complete persisted audit of every verification run, assertion outcome, timing metric, and evidence snapshot.
            </p>
          </div>
        </div>

        <div className="qa-filter-bar">
          <label className="qa-search-field">
            <span className="visually-hidden">Search execution history</span>
            <input
              type="search"
              className="ws-input"
              placeholder="Search by run ID, title, category, or sandbox..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="qa-inline-select">
            <span>Status</span>
            <select
              className="ws-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              <option value="PASSED">Passed</option>
              <option value="FAILED">Failed</option>
              <option value="BLOCKED">Blocked</option>
              <option value="RUNNING">Running</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </label>
        </div>

        {filtered.length === 0 ? (
          <div className="qa-empty">
            <History size={16} aria-hidden="true" />
            <span>No matching test executions recorded yet.</span>
          </div>
        ) : (
          <div className="qa-trace-list">
            {filtered.map((run) => {
              const isOpen = expandedId === run.id;
              const cfg = run.configSnapshot ?? {};
              return (
                <article key={run.id} className="qa-trace-item">
                  <div className="qa-trace-header-row">
                    <button
                      type="button"
                      className="qa-trace-trigger"
                      aria-expanded={isOpen}
                      onClick={() => setExpandedId(isOpen ? null : run.id)}
                    >
                      <span className="qa-trace-left">
                        {isOpen ? (
                          <ChevronDown size={15} aria-hidden="true" />
                        ) : (
                          <ChevronRight size={15} aria-hidden="true" />
                        )}
                        <strong>{run.title}</strong>
                        <span className="qa-cell-sub qa-mono">
                          {run.id} · {run.triggeredBy} · {formatShortTime(run.startedAt)}
                        </span>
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
                    <div className="qa-trace-ops">
                      {run.status === "RUNNING" ? (
                        <button
                          type="button"
                          className="ws-btn qa-btn-danger"
                          onClick={() => cancelRun(run.id)}
                        >
                          <StopCircle size={13} aria-hidden="true" />
                          <span>Cancel</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ws-btn"
                          disabled={busyAction !== null}
                          onClick={() =>
                            onRunTest(
                              {
                                action: (cfg.action as QaRunRequest["action"]) || "operations",
                                sandboxId: run.sandboxId,
                                scenarioId: run.scenarioId,
                                operationScenarioId: cfg.operationScenarioId as QaRunRequest["operationScenarioId"],
                                agentId: cfg.agentId as QaRunRequest["agentId"],
                                provider: cfg.provider as string | undefined,
                                workflowTriggerId: cfg.workflowTriggerId as QaRunRequest["workflowTriggerId"],
                                loadProfileId: cfg.loadProfileId as QaRunRequest["loadProfileId"],
                                regressionSuites: cfg.regressionSuites as QaRunRequest["regressionSuites"],
                                executionMode: run.executionMode,
                              },
                              `Retry — ${run.title}`,
                            )
                          }
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                          <span>Retry</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="qa-trace-body">
                      <p className="qa-muted">
                        <strong>Environment:</strong> {run.environment} · <strong>Summary:</strong>{" "}
                        {run.summary}
                      </p>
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

const BUG_STATUSES: BugStatus[] = [
  "NEW",
  "INVESTIGATING",
  "IN_PROGRESS",
  "FIXED",
  "RETESTING",
  "RESOLVED",
];

export function QaBugsPanel({
  data,
  onRefresh,
  onNotify,
}: QaPanelSharedProps) {
  const [sevFilter, setSevFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyBugId, setBusyBugId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});

  const filtered = data.bugs.filter((b) => {
    if (sevFilter !== "ALL" && b.severity !== sevFilter) return false;
    if (statusFilter !== "ALL" && b.status !== statusFilter) return false;
    return true;
  });

  async function updateBug(
    bug: BugReportRecord,
    patch: { status?: BugStatus; severity?: BugSeverity; notes?: string },
  ) {
    setBusyBugId(bug.id);
    try {
      const res = await fetch(`/api/qa/bugs/${bug.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Failed to update bug report.");
      }
      onNotify("ok", `Updated bug ${bug.id} (${json.bug.status}).`);
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBugId(null);
    }
  }

  async function runVerifiedRetest(bug: BugReportRecord) {
    setBusyBugId(bug.id);
    try {
      const res = await fetch(`/api/qa/bugs/${bug.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Retest execution failed.");
      }
      onNotify(
        json.resolved ? "ok" : "error",
        json.resolved
          ? `Verified retest ${json.execution.id} PASSED — Bug ${bug.id} transitioned to RESOLVED.`
          : `Retest ${json.execution.id} finished ${json.execution.status} — Bug ${bug.id} remains open.`,
      );
      await onRefresh();
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyBugId(null);
    }
  }

  return (
    <div className="qa-stack">
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Bug &amp; Failure Management ({data.bugs.length})</h3>
            <p className="qa-muted">
              Every failed assertion automatically generates a structured bug report with logs and investigation guidance. Issues can NEVER be marked RESOLVED without a verified passing retest execution.
            </p>
          </div>
        </div>

        <div className="qa-filter-bar">
          <label className="qa-inline-select">
            <span>Severity</span>
            <select
              className="ws-select"
              value={sevFilter}
              onChange={(e) => setSevFilter(e.target.value)}
            >
              <option value="ALL">All Severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="HIGH">High</option>
              <option value="MEDIUM">Medium</option>
              <option value="LOW">Low</option>
            </select>
          </label>
          <label className="qa-inline-select">
            <span>Status</span>
            <select
              className="ws-select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="ALL">All Statuses</option>
              {BUG_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </label>
        </div>

        {filtered.length === 0 ? (
          <div className="qa-empty">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>
              {data.bugs.length === 0
                ? "Zero failed assertions logged so far. Any failing test will automatically open a structured bug report here."
                : "No bug reports match the selected filters."}
            </span>
          </div>
        ) : (
          <div className="qa-bug-list">
            {filtered.map((bug) => {
              const draft = notesDraft[bug.id] ?? bug.notes ?? "";
              return (
                <article key={bug.id} className="qa-bug-card">
                  <div className="qa-bug-head">
                    <div>
                      <div className="qa-meta-row">
                        <span className={`qa-status-label ${toneClassForStatus(bug.severity)}`}>
                          {bug.severity}
                        </span>
                        <span className={`qa-status-label ${toneClassForStatus(bug.status)}`}>
                          {bug.status}
                        </span>
                        <span className="qa-mono">{bug.id}</span>
                        <span>·</span>
                        <span className="qa-mono">Run {bug.executionId}</span>
                        <span>·</span>
                        <span>{formatShortTime(bug.createdAt)}</span>
                      </div>
                      <h4 className="qa-bug-title">{bug.title}</h4>
                    </div>
                    <div className="qa-row-actions">
                      <select
                        className="ws-select qa-select-compact"
                        aria-label={`Status for ${bug.id}`}
                        value={bug.status}
                        disabled={busyBugId === bug.id}
                        onChange={(e) =>
                          updateBug(bug, { status: e.target.value as BugStatus })
                        }
                      >
                        {BUG_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="ws-btn ws-btn-primary"
                        disabled={busyBugId === bug.id}
                        onClick={() => runVerifiedRetest(bug)}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        <span>{busyBugId === bug.id ? "Retesting..." : "Run Verified Retest"}</span>
                      </button>
                    </div>
                  </div>

                  <dl className="qa-spec-list">
                    <div>
                      <dt>Error</dt>
                      <dd className="qa-text-crit">{bug.errorMessage}</dd>
                    </div>
                    <div>
                      <dt>Expected</dt>
                      <dd>{bug.expectedResult}</dd>
                    </div>
                    <div>
                      <dt>Actual</dt>
                      <dd>{bug.actualResult}</dd>
                    </div>
                    <div>
                      <dt>Recommended Fix</dt>
                      <dd>{bug.suggestedInvestigation}</dd>
                    </div>
                    {bug.remediationSteps && bug.remediationSteps.length > 0 && (
                      <div>
                        <dt>Step-by-Step Fix Checklist</dt>
                        <dd>
                          <ol style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "0.25rem" }}>
                            {bug.remediationSteps.map((stepText, i) => (
                              <li key={i}>{stepText}</li>
                            ))}
                          </ol>
                        </dd>
                      </div>
                    )}
                    {bug.likelyFiles && bug.likelyFiles.length > 0 && (
                      <div>
                        <dt>Likely Files to Inspect</dt>
                        <dd className="qa-mono">{bug.likelyFiles.join(", ")}</dd>
                      </div>
                    )}
                    {bug.verifiedRetestExecutionId && (
                      <div>
                        <dt>Verified Retest</dt>
                        <dd className="qa-text-ok qa-mono">
                          {bug.verifiedRetestExecutionId} ({formatShortTime(bug.verifiedRetestAt)})
                        </dd>
                      </div>
                    )}
                  </dl>

                  <div className="qa-bug-notes">
                    <label className="qa-field">
                      <span>Investigation Notes</span>
                      <div className="qa-inline-input">
                        <input
                          className="ws-input"
                          value={draft}
                          placeholder="Add root-cause or fix notes..."
                          onChange={(e) =>
                            setNotesDraft((prev) => ({ ...prev, [bug.id]: e.target.value }))
                          }
                        />
                        <button
                          type="button"
                          className="ws-btn"
                          disabled={busyBugId === bug.id}
                          onClick={() => updateBug(bug, { notes: draft })}
                        >
                          Save Notes
                        </button>
                      </div>
                    </label>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Immutable Admin Audit Log */}
      <section className="qa-panel">
        <div className="qa-panel-head">
          <div>
            <h3>Internal Admin Audit Trail ({data.auditLogs.length})</h3>
            <p className="qa-muted">
              Every sandbox creation, reset, purge, mock fault override, bug transition, and test execution is recorded here.
            </p>
          </div>
        </div>
        {data.auditLogs.length === 0 ? (
          <div className="qa-empty">No administrative QA events recorded yet.</div>
        ) : (
          <div className="qa-table-wrap">
            <table className="qa-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Administrator</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.auditLogs.slice(0, 25).map((log) => (
                  <tr key={log.id}>
                    <td className="qa-nowrap">{formatShortTime(log.createdAt)}</td>
                    <td className="qa-mono">{log.actorEmail}</td>
                    <td className="qa-mono">{log.action}</td>
                    <td className="qa-mono">
                      {log.targetType}
                      {log.targetId ? ` · ${log.targetId}` : ""}
                    </td>
                    <td>{log.detail}</td>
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
