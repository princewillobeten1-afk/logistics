"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, PackageCheck, Play, Send } from "lucide-react";
import type { DispatchTaskRecord, DispatchTaskStatus } from "@/lib/dispatch/handover";

const STEPS: Array<{ key: DispatchTaskStatus; label: string }> = [
  { key: "READY_TO_PICK", label: "Booked / Ready" },
  { key: "PICKING", label: "Picking" },
  { key: "PACKED", label: "Packed" },
  { key: "DISPATCHED", label: "Dispatched (In Transit)" },
];

export function ShipmentDispatchCard({
  shipmentId,
  shipmentRef,
  shipmentState,
  initialTask,
  canEdit,
}: {
  shipmentId: string;
  shipmentRef: string;
  shipmentState: string;
  initialTask: DispatchTaskRecord | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [task, setTask] = useState<DispatchTaskRecord | null>(initialTask);
  const [busy, setBusy] = useState(false);
  const [showPackForm, setShowPackForm] = useState(false);
  const [showDispatchForm, setShowDispatchForm] = useState(false);
  const [packageCount, setPackageCount] = useState(
    initialTask?.packageCount ? String(initialTask.packageCount) : "1",
  );
  const [actualWeightKg, setActualWeightKg] = useState(
    initialTask?.actualWeightKg
      ? String(initialTask.actualWeightKg)
      : initialTask?.declaredWeightKg
        ? String(initialTask.declaredWeightKg)
        : "",
  );
  const [trackingRef, setTrackingRef] = useState(initialTask?.trackingRef ?? "");
  const [notes, setNotes] = useState(initialTask?.handoverNotes ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const currentStatus: DispatchTaskStatus =
    task?.status ??
    (shipmentState === "IN_TRANSIT" || shipmentState === "DELIVERED" || shipmentState === "CLOSED"
      ? "DISPATCHED"
      : "READY_TO_PICK");

  const activeIdx = Math.max(
    0,
    STEPS.findIndex((s) => s.key === currentStatus),
  );

  const advance = async (
    nextStatus: "PICKING" | "PACKED" | "DISPATCHED",
    extra?: Record<string, unknown>,
  ) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "ControlTowerDispatch",
        },
        body: JSON.stringify({
          shipmentId,
          shipmentRef,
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
        setMsg({ ok: false, text: data.error ?? "Failed to update dispatch stage." });
        return;
      }
      setTask(data.task);
      setShowPackForm(false);
      setShowDispatchForm(false);
      setMsg({
        ok: true,
        text:
          nextStatus === "DISPATCHED"
            ? "Handover confirmed! Shipment is now In Transit and AI tracking/customer alerts have been triggered."
            : data.weightVarianceFlagged
              ? "Marked Packed with a non-blocking Weight Variance flag (>20%)."
              : `Updated warehouse floor stage to ${nextStatus}.`,
      });
      window.dispatchEvent(new CustomEvent("logisops:notifications-dirty"));
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Network error reaching dispatch service." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sdc-card">
      <div className="sdc-head">
        <div>
          <strong>Warehouse Preparation &amp; Dispatch Handover</strong>
          <p>
            Coordinate physical picking, weighing/packing, and carrier gate-out so AI
            tracking and customer notifications fire on verified dispatch.
          </p>
        </div>

        {canEdit && currentStatus !== "DISPATCHED" && currentStatus !== "SHORT_STOCK" ? (
          <div className="dw-actions">
            {currentStatus === "READY_TO_PICK" ? (
              <button
                type="button"
                className="dw-btn-primary"
                disabled={busy}
                onClick={() => void advance("PICKING")}
              >
                <Play size={12} aria-hidden="true" />
                <span>Start Picking</span>
              </button>
            ) : null}
            {currentStatus === "PICKING" || currentStatus === "READY_TO_PICK" ? (
              <button
                type="button"
                className="dw-btn-outline"
                disabled={busy}
                onClick={() => {
                  setShowDispatchForm(false);
                  setShowPackForm((p) => !p);
                }}
              >
                <PackageCheck size={12} aria-hidden="true" />
                <span>Mark Packed</span>
              </button>
            ) : null}
            <button
              type="button"
              className="dw-btn-primary"
              disabled={busy}
              onClick={() => {
                setShowPackForm(false);
                setShowDispatchForm((p) => !p);
              }}
            >
              <Send size={12} aria-hidden="true" />
              <span>Confirm Dispatched</span>
            </button>
          </div>
        ) : null}
      </div>

      <ol className="sdc-stepper">
        {STEPS.map((step, i) => {
          const done = i <= activeIdx;
          return (
            <li key={step.key} className={`sdc-step${done ? " is-done" : ""}`}>
              <span className="sdc-step-dot">{done ? "✓" : i + 1}</span>
              <span>{step.label}</span>
            </li>
          );
        })}
      </ol>

      {msg ? (
        <div className={`dw-banner ${msg.ok ? "is-ok" : "is-err"}`}>
          {msg.ok ? (
            <CheckCircle2 size={14} aria-hidden="true" />
          ) : (
            <AlertTriangle size={14} aria-hidden="true" />
          )}
          <span>{msg.text}</span>
        </div>
      ) : null}

      {showPackForm || showDispatchForm ? (
        <form
          className="dw-form-grid"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            void advance(showDispatchForm ? "DISPATCHED" : "PACKED", {
              packageCount: Number(packageCount) || 1,
              actualWeightKg: Number(actualWeightKg) || null,
              trackingRef: showDispatchForm ? trackingRef.trim() || null : null,
              handoverNotes: notes.trim() || null,
            });
          }}
        >
          <label className="tac-field">
            <span>Packages / Cartons</span>
            <input
              type="number"
              min={1}
              value={packageCount}
              onChange={(e) => setPackageCount(e.target.value)}
            />
          </label>
          <label className="tac-field">
            <span>Actual Weight (kg)</span>
            <input
              type="number"
              step="0.1"
              min={0.1}
              value={actualWeightKg}
              onChange={(e) => setActualWeightKg(e.target.value)}
              placeholder="Actual scale weight"
            />
          </label>
          {showDispatchForm ? (
            <label className="tac-field">
              <span>Waybill / Tracking Ref</span>
              <input
                type="text"
                value={trackingRef}
                onChange={(e) => setTrackingRef(e.target.value)}
                placeholder="Optional carrier waybill"
              />
            </label>
          ) : null}
          <label className="tac-field">
            <span>Handover Note</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Dock bay / carrier driver"
            />
          </label>
          <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8 }}>
            <button type="submit" className="tac-btn-primary" disabled={busy}>
              <span>
                {showDispatchForm ? "Confirm Dispatched & Notify AI" : "Save Packed Details"}
              </span>
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
