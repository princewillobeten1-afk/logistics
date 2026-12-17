"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, PackageCheck, Play, Send, Truck } from "lucide-react";
import type { DispatchTaskRecord, DispatchTaskStatus } from "@/lib/dispatch/handover";

const FILTER_TABS: Array<{ key: "ALL" | DispatchTaskStatus; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "READY_TO_PICK", label: "Ready to Pick" },
  { key: "PICKING", label: "Picking" },
  { key: "PACKED", label: "Packed" },
  { key: "DISPATCHED", label: "Dispatched" },
  { key: "SHORT_STOCK", label: "Short Stock" },
];

function formatSlaCountdown(dueIso: string | null, status: DispatchTaskStatus): {
  label: string;
  tone: "ok" | "warn" | "bad" | "muted";
} {
  if (status === "DISPATCHED") {
    return { label: "In Transit", tone: "ok" };
  }
  if (status === "SHORT_STOCK") {
    return { label: "Exception Open", tone: "bad" };
  }
  if (!dueIso) {
    return { label: "No cutoff", tone: "muted" };
  }
  const diffMs = Date.parse(dueIso) - Date.now();
  const absHrs = Math.round(Math.abs(diffMs) / 3_600_000);
  if (diffMs < 0) {
    return { label: absHrs <= 1 ? "Overdue (<1h)" : `Overdue (${absHrs}h)`, tone: "bad" };
  }
  if (diffMs < 2 * 3_600_000) {
    return { label: `Due in ${Math.max(15, Math.round(diffMs / 60_000))}m`, tone: "warn" };
  }
  return { label: `Due in ${absHrs}h`, tone: "ok" };
}

function statusLabel(s: DispatchTaskStatus): string {
  switch (s) {
    case "READY_TO_PICK":
      return "Ready to Pick";
    case "PICKING":
      return "Picking";
    case "PACKED":
      return "Packed";
    case "DISPATCHED":
      return "Dispatched";
    case "SHORT_STOCK":
      return "Short Stock";
    case "CANCELLED":
      return "Cancelled";
  }
}

export function DispatchQueueWorkbench({
  initialTasks,
  canEdit,
  focusRef,
}: {
  initialTasks: DispatchTaskRecord[];
  canEdit: boolean;
  focusRef?: string | null;
}) {
  const router = useRouter();
  const [tasks, setTasks] = useState<DispatchTaskRecord[]>(initialTasks);
  const [filter, setFilter] = useState<"ALL" | DispatchTaskStatus>("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<{
    mode: "PACK" | "DISPATCH" | "SHORT_STOCK";
    task: DispatchTaskRecord;
  } | null>(null);

  // Modal form inputs
  const [packageCount, setPackageCount] = useState("1");
  const [actualWeightKg, setActualWeightKg] = useState("");
  const [sealNumber, setSealNumber] = useState("");
  const [trackingRef, setTrackingRef] = useState("");
  const [handoverNotes, setHandoverNotes] = useState("");
  const [shortReason, setShortReason] = useState("");
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const visibleTasks = useMemo(() => {
    if (filter === "ALL") return tasks;
    return tasks.filter((t) => t.status === filter);
  }, [tasks, filter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: tasks.length };
    for (const t of tasks) {
      map[t.status] = (map[t.status] ?? 0) + 1;
    }
    return map;
  }, [tasks]);

  const openModal = (mode: "PACK" | "DISPATCH" | "SHORT_STOCK", task: DispatchTaskRecord) => {
    setFeedback(null);
    setPackageCount(task.packageCount ? String(task.packageCount) : "1");
    setActualWeightKg(
      task.actualWeightKg
        ? String(task.actualWeightKg)
        : task.declaredWeightKg
          ? String(task.declaredWeightKg)
          : "",
    );
    setSealNumber(task.sealNumber ?? "");
    setTrackingRef(task.trackingRef ?? "");
    setHandoverNotes(task.handoverNotes ?? "");
    setShortReason("");
    setActiveModal({ mode, task });
  };

  const runTransition = async (
    task: DispatchTaskRecord,
    nextStatus: "PICKING" | "PACKED" | "DISPATCHED" | "SHORT_STOCK",
    extra?: Record<string, unknown>,
  ) => {
    setBusyId(task.shipmentId);
    setFeedback(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "ControlTowerDispatch",
        },
        body: JSON.stringify({
          shipmentId: task.shipmentId,
          shipmentRef: task.shipmentRef,
          nextStatus,
          ...extra,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        task?: DispatchTaskRecord;
        weightVarianceFlagged?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.task) {
        setFeedback({
          ok: false,
          text: data.error ?? "Failed to update warehouse dispatch status.",
        });
        return;
      }

      setTasks((prev) =>
        prev.map((t) => (t.shipmentId === data.task!.shipmentId ? data.task! : t)),
      );
      setActiveModal(null);
      setFeedback({
        ok: true,
        text:
          nextStatus === "DISPATCHED"
            ? `${task.shipmentRef} confirmed Dispatched -> In Transit. AI agents and customer notifications have been triggered.`
            : data.weightVarianceFlagged
              ? `${task.shipmentRef} marked Packed (Weight Variance >20% flagged for ops review without blocking dispatch).`
              : `${task.shipmentRef} updated to ${statusLabel(nextStatus)}.`,
      });
      window.dispatchEvent(new CustomEvent("logisops:notifications-dirty"));
      router.refresh();
    } catch {
      setFeedback({ ok: false, text: "Network error communicating with dispatch API." });
    } finally {
      setBusyId(null);
    }
  };

  const declared = activeModal?.task.declaredWeightKg ?? null;
  const typedWeight = Number(actualWeightKg);
  const variancePct =
    declared &&
    declared > 0 &&
    Number.isFinite(typedWeight) &&
    typedWeight > 0 &&
    Math.abs(typedWeight - declared) / declared > 0.2 &&
    Math.abs(typedWeight - declared) >= 5
      ? Math.round((Math.abs(typedWeight - declared) / declared) * 100)
      : null;

  return (
    <div className="dw-wrap">
      <div className="dw-toolbar">
        <div className="dw-tabs" role="tablist" aria-label="Dispatch status filter">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter === tab.key}
              className={`dw-tab${filter === tab.key ? " is-active" : ""}`}
              onClick={() => setFilter(tab.key)}
            >
              <span>{tab.label}</span>
              <span className="dw-tab-count">{counts[tab.key] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {feedback ? (
        <div
          className={`dw-banner ${feedback.ok ? "is-ok" : "is-err"}`}
          role={feedback.ok ? "status" : "alert"}
        >
          {feedback.ok ? (
            <CheckCircle2 size={15} aria-hidden="true" />
          ) : (
            <AlertTriangle size={15} aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {activeModal ? (
        <form
          className="dw-drawer"
          onSubmit={(e) => {
            e.preventDefault();
            if (activeModal.mode === "PACK") {
              void runTransition(activeModal.task, "PACKED", {
                packageCount: Number(packageCount) || 1,
                actualWeightKg: Number(actualWeightKg) || null,
                sealNumber: sealNumber.trim() || null,
                handoverNotes: handoverNotes.trim() || null,
              });
            } else if (activeModal.mode === "DISPATCH") {
              void runTransition(activeModal.task, "DISPATCHED", {
                packageCount: Number(packageCount) || null,
                actualWeightKg: Number(actualWeightKg) || null,
                sealNumber: sealNumber.trim() || null,
                trackingRef: trackingRef.trim() || null,
                handoverNotes: handoverNotes.trim() || null,
              });
            } else {
              void runTransition(activeModal.task, "SHORT_STOCK", {
                shortStockReason: shortReason.trim() || "Insufficient physical stock at pick.",
              });
            }
          }}
        >
          <div className="dw-drawer-head">
            <div>
              <strong>
                {activeModal.mode === "PACK"
                  ? `Confirm Packing — ${activeModal.task.shipmentRef}`
                  : activeModal.mode === "DISPATCH"
                    ? `Confirm Handover & Dispatched — ${activeModal.task.shipmentRef}`
                    : `Report Short Stock — ${activeModal.task.shipmentRef}`}
              </strong>
              <p>
                {activeModal.task.originCity ?? "Origin"} →{" "}
                {activeModal.task.destinationCity ?? "Destination"}
                {activeModal.task.cargoDescription
                  ? ` · ${activeModal.task.cargoDescription}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              className="dw-btn-ghost"
              onClick={() => setActiveModal(null)}
            >
              Cancel
            </button>
          </div>

          {activeModal.mode === "SHORT_STOCK" ? (
            <label className="tac-field">
              <span>Shortfall Details (escalates to Orchestrator &amp; Exceptions)</span>
              <input
                type="text"
                value={shortReason}
                onChange={(e) => setShortReason(e.target.value)}
                placeholder="e.g. Only 3 of 5 units available on rack B4"
                required
              />
            </label>
          ) : (
            <div className="dw-form-grid">
              <label className="tac-field">
                <span>Cartons / Packages</span>
                <input
                  type="number"
                  min={1}
                  value={packageCount}
                  onChange={(e) => setPackageCount(e.target.value)}
                />
              </label>

              <label className="tac-field">
                <span>
                  Actual Weight (kg)
                  {declared ? ` · Declared ${declared} kg` : ""}
                </span>
                <input
                  type="number"
                  step="0.1"
                  min={0.1}
                  value={actualWeightKg}
                  onChange={(e) => setActualWeightKg(e.target.value)}
                  placeholder="Enter weighed kg"
                />
              </label>

              <label className="tac-field">
                <span>Seal / LPN Number</span>
                <input
                  type="text"
                  value={sealNumber}
                  onChange={(e) => setSealNumber(e.target.value)}
                  placeholder="e.g. SEAL-4091"
                />
              </label>

              {activeModal.mode === "DISPATCH" ? (
                <label className="tac-field">
                  <span>Carrier Waybill / Tracking Ref</span>
                  <input
                    type="text"
                    value={trackingRef}
                    onChange={(e) => setTrackingRef(e.target.value)}
                    placeholder="e.g. AWB-8839201"
                  />
                </label>
              ) : null}

              <label className="tac-field" style={{ gridColumn: "1 / -1" }}>
                <span>Handover / Driver Notes</span>
                <input
                  type="text"
                  value={handoverNotes}
                  onChange={(e) => setHandoverNotes(e.target.value)}
                  placeholder="e.g. Handed over to driver at Bay 3"
                />
              </label>
            </div>
          )}

          {variancePct !== null ? (
            <div className="tac-warning-box" role="status">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>
                Weight differs by {variancePct}% from customer order ({declared} kg).
                Saving will flag a non-blocking Weight Variance review for Ops.
              </span>
            </div>
          ) : null}

          <div className="dw-drawer-actions">
            <button
              type="submit"
              className="tac-btn-primary"
              disabled={busyId === activeModal.task.shipmentId}
            >
              {activeModal.mode === "PACK" ? (
                <>
                  <PackageCheck size={14} aria-hidden="true" />
                  <span>Save &amp; Mark Packed</span>
                </>
              ) : activeModal.mode === "DISPATCH" ? (
                <>
                  <Send size={14} aria-hidden="true" />
                  <span>Confirm Dispatched &amp; Notify AI</span>
                </>
              ) : (
                <>
                  <AlertTriangle size={14} aria-hidden="true" />
                  <span>Raise Short Stock Exception</span>
                </>
              )}
            </button>
          </div>
        </form>
      ) : null}

      {visibleTasks.length === 0 ? (
        <div className="tac-empty" style={{ margin: "1rem" }}>
          <strong>No tasks in this stage</strong>
          <p>
            Booked orders arrive here automatically with in-app, Email, and Slack alerts
            so warehouse teams can pick, pack, and notify the AI agents when shipped.
          </p>
        </div>
      ) : (
        <div
          className="scroller"
          tabIndex={0}
          role="region"
          aria-label="Warehouse picking, packing and dispatch workbench"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Shipment</th>
                <th scope="col">Floor Stage</th>
                <th scope="col">Lane &amp; Carrier</th>
                <th scope="col">Cargo &amp; Weight</th>
                <th scope="col">Packing / Ref</th>
                <th scope="col">SLA Cutoff</th>
                <th scope="col">Handover Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleTasks.map((task) => {
                const sla = formatSlaCountdown(task.dispatchDueAt, task.status);
                const isFocused =
                  focusRef && task.shipmentRef.toUpperCase() === focusRef.toUpperCase();
                const isBusy = busyId === task.shipmentId;
                return (
                  <tr
                    key={task.id}
                    className={isFocused ? "dw-row-focused" : undefined}
                  >
                    <td className="ref">
                      <Link
                        href={`/shipments/${encodeURIComponent(task.shipmentRef)}`}
                        className="tac-link"
                      >
                        {task.shipmentRef}
                      </Link>
                      {task.orderRef ? (
                        <div className="text-faint text-xs">{task.orderRef}</div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`dw-stage dw-stage-${task.status.toLowerCase()}`}>
                        {statusLabel(task.status)}
                      </span>
                      {task.assignedToName ? (
                        <div className="text-faint text-xs">{task.assignedToName}</div>
                      ) : null}
                    </td>
                    <td>
                      <div>
                        {task.originCity ?? "—"} → {task.destinationCity ?? "—"}
                      </div>
                      <div className="text-faint text-xs">
                        {task.warehouseCode ?? "Origin dock"}
                        {task.carrierName ? ` · ${task.carrierName}` : ""}
                      </div>
                    </td>
                    <td className="num">
                      <div>
                        {task.cargoDescription
                          ? task.cargoDescription.slice(0, 36)
                          : "General cargo"}
                      </div>
                      <div className="text-faint text-xs">
                        {task.quantity ? `${task.quantity} unit(s)` : ""}
                        {task.declaredWeightKg
                          ? `${task.quantity ? " · " : ""}${task.declaredWeightKg} kg declared`
                          : ""}
                        {task.actualWeightKg ? ` (${task.actualWeightKg} kg actual)` : ""}
                      </div>
                    </td>
                    <td className="num">
                      {task.packageCount ? `${task.packageCount} pkg` : "—"}
                      {task.trackingRef ? (
                        <div className="text-faint text-xs">{task.trackingRef}</div>
                      ) : task.sealNumber ? (
                        <div className="text-faint text-xs">Seal {task.sealNumber}</div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`dw-sla dw-sla-${sla.tone}`}>{sla.label}</span>
                    </td>
                    <td>
                      {!canEdit ? (
                        <span className="text-faint text-xs">Read-only</span>
                      ) : task.status === "READY_TO_PICK" ? (
                        <div className="dw-actions">
                          <button
                            type="button"
                            className="dw-btn-primary"
                            disabled={isBusy}
                            onClick={() => void runTransition(task, "PICKING")}
                          >
                            <Play size={12} aria-hidden="true" />
                            <span>Start Picking</span>
                          </button>
                          <button
                            type="button"
                            className="dw-btn-outline"
                            disabled={isBusy}
                            onClick={() => openModal("DISPATCH", task)}
                            title="Direct handover shortcut"
                          >
                            <Truck size={12} aria-hidden="true" />
                            <span>Quick Dispatch</span>
                          </button>
                          <button
                            type="button"
                            className="dw-btn-danger"
                            disabled={isBusy}
                            onClick={() => openModal("SHORT_STOCK", task)}
                            title="Report stock shortfall"
                          >
                            Short
                          </button>
                        </div>
                      ) : task.status === "PICKING" ? (
                        <div className="dw-actions">
                          <button
                            type="button"
                            className="dw-btn-primary"
                            disabled={isBusy}
                            onClick={() => openModal("PACK", task)}
                          >
                            <PackageCheck size={12} aria-hidden="true" />
                            <span>Mark Packed</span>
                          </button>
                          <button
                            type="button"
                            className="dw-btn-danger"
                            disabled={isBusy}
                            onClick={() => openModal("SHORT_STOCK", task)}
                          >
                            Short
                          </button>
                        </div>
                      ) : task.status === "PACKED" ? (
                        <div className="dw-actions">
                          <button
                            type="button"
                            className="dw-btn-primary"
                            disabled={isBusy}
                            onClick={() => openModal("DISPATCH", task)}
                          >
                            <Send size={12} aria-hidden="true" />
                            <span>Confirm Dispatched</span>
                          </button>
                        </div>
                      ) : task.status === "DISPATCHED" ? (
                        <span className="tac-good text-xs">Sent to Transit &amp; AI</span>
                      ) : (
                        <Link href="/exceptions" className="tac-link text-xs">
                          View Exception
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
