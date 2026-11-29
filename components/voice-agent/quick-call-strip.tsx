"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, PhoneCall, PhoneForwarded, ShieldAlert } from "lucide-react";
import type { VoiceCallDTO, VoicePartyRole } from "@/lib/voice-agent";

interface ShipmentQuickCallStripProps {
  shipmentReference: string;
  originCity: string;
  destinationCity: string;
  customerRef?: string | null;
  originContactName?: string | null;
  originContactPhone?: string | null;
  destinationContactName?: string | null;
  destinationContactPhone?: string | null;
}

export function ShipmentQuickCallStrip({
  shipmentReference,
  originCity,
  destinationCity,
  customerRef,
  originContactName,
  originContactPhone,
  destinationContactName,
  destinationContactPhone,
}: ShipmentQuickCallStripProps) {
  const [busyRole, setBusyRole] = useState<VoicePartyRole | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
    callId?: string;
  } | null>(null);

  const targets: Array<{
    role: VoicePartyRole;
    label: string;
    counterpartyName: string;
    phone: string | null;
    objective: string;
  }> = [
    {
      role: "WAREHOUSE",
      label: "Call Warehouse",
      counterpartyName: `${destinationCity} Receiving Warehouse`,
      phone: destinationContactPhone ?? null,
      objective: `Confirm inbound receiving dock bay and unloading window for shipment ${shipmentReference} arriving from ${originCity} to ${destinationCity}.`,
    },
    {
      role: "SUPPLIER",
      label: "Call Supplier",
      counterpartyName: originContactName || `${originCity} Supplier Dispatch`,
      phone: originContactPhone ?? null,
      objective: `Verify goods are packed, labeled, and staged for carrier pickup on shipment ${shipmentReference} (${originCity} to ${destinationCity}).`,
    },
    {
      role: "CUSTOMER",
      label: "Call Customer",
      counterpartyName: customerRef || destinationContactName || `${destinationCity} Consignee`,
      phone: destinationContactPhone ?? null,
      objective: `Share customer-safe delivery status and confirm receiving hours for shipment ${shipmentReference} heading to ${destinationCity}.`,
    },
  ];

  async function triggerQuickDispatch(target: (typeof targets)[number]) {
    setBusyRole(target.role);
    setFeedback(null);
    try {
      const res = await fetch("/api/voice-agent/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          direction: "OUTBOUND",
          partyRole: target.role,
          counterpartyName: target.counterpartyName,
          phoneNumber: target.phone,
          shipmentReference,
          objective: target.objective,
          triggerSource: "MANUAL",
          transport: target.phone ? "TWILIO_PSTN" : "LIVE_STUDIO",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        twilioNote?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.call) {
        setFeedback({
          tone: "error",
          text: data.error || "Could not dispatch voice call.",
        });
        return;
      }
      if (data.call.status === "AWAITING_APPROVAL") {
        setFeedback({
          tone: "warn",
          text: `Approval required before calling ${target.counterpartyName}. Queued in Voice Agent.`,
          callId: data.call.id,
        });
      } else {
        setFeedback({
          tone: "ok",
          text:
            data.twilioNote ||
            `Voice Agent queued outbound ${target.role.toLowerCase()} call to ${target.counterpartyName}.`,
          callId: data.call.id,
        });
      }
    } catch {
      setFeedback({
        tone: "error",
        text: "Network error triggering Voice Agent call.",
      });
    } finally {
      setBusyRole(null);
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <PhoneCall
            size={14}
            strokeWidth={1.85}
            className="text-[var(--accent)] shrink-0"
            aria-hidden="true"
          />
          <span className="font-semibold text-[var(--ink)]">
            Supply Chain Voice Agent
          </span>
          <span aria-hidden="true" className="text-[var(--ink-3)]">
            ·
          </span>
          <span className="text-[var(--ink-3)]">
            Place autonomous calls or open pre-filled Live Studio
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {targets.map((t) => {
            const qs = new URLSearchParams({
              shipment: shipmentReference,
              party: t.role,
              direction: "OUTBOUND",
              name: t.counterpartyName,
              objective: t.objective,
              ...(t.phone ? { phone: t.phone } : {}),
            });
            return (
              <div
                key={t.role}
                className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--ground)] overflow-hidden"
              >
                <Link
                  href={`/voice-agent?${qs.toString()}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)] transition-colors"
                >
                  <PhoneCall size={12} aria-hidden="true" />
                  <span>{t.label}</span>
                </Link>
                <button
                  type="button"
                  disabled={busyRole === t.role}
                  onClick={() => void triggerQuickDispatch(t)}
                  title={`Queue autonomous ${t.role.toLowerCase()} call immediately`}
                  className="border-l border-[var(--border)] px-2 py-1 text-[11px] text-[var(--accent)] hover:bg-[var(--accent)]/10 transition-colors disabled:opacity-50"
                >
                  {busyRole === t.role ? "…" : <PhoneForwarded size={12} aria-hidden="true" />}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {feedback ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 ${
              feedback.tone === "ok"
                ? "text-[var(--ok)]"
                : feedback.tone === "warn"
                  ? "text-[var(--warn)]"
                  : "text-[var(--crit)]"
            }`}
          >
            {feedback.tone === "warn" ? (
              <ShieldAlert size={13} aria-hidden="true" />
            ) : (
              <CheckCircle2 size={13} aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </span>
          <Link
            href="/voice-agent?tab=queue"
            className="text-[var(--accent)] font-medium hover:underline"
          >
            View in Voice Agent
          </Link>
        </div>
      ) : null}
    </div>
  );
}

interface WarehouseQuickCallButtonProps {
  warehouseCode: string;
  warehouseName: string;
  city: string;
}

export function WarehouseQuickCallButton({
  warehouseCode,
  warehouseName,
  city,
}: WarehouseQuickCallButtonProps) {
  const [status, setStatus] = useState<"idle" | "busy" | "sent">("idle");

  const objective = `Confirm receiving dock capacity, inbound arrival slots, and dispatch staging readiness at ${warehouseName} (${warehouseCode}, ${city || "hub"}).`;
  const qs = new URLSearchParams({
    warehouse: warehouseCode,
    party: "WAREHOUSE",
    direction: "OUTBOUND",
    name: `${warehouseName} (${warehouseCode})`,
    objective,
  });

  async function queueDockCall() {
    setStatus("busy");
    try {
      const res = await fetch("/api/voice-agent/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          direction: "OUTBOUND",
          partyRole: "WAREHOUSE",
          counterpartyName: `${warehouseName} (${warehouseCode})`,
          warehouseCode,
          objective,
          triggerSource: "MANUAL",
          transport: "LIVE_STUDIO",
        }),
      });
      if (res.ok) {
        setStatus("sent");
        setTimeout(() => setStatus("idle"), 3500);
      } else {
        setStatus("idle");
      }
    } catch {
      setStatus("idle");
    }
  }

  return (
    <div className="inline-flex items-center gap-1">
      <Link
        href={`/voice-agent?${qs.toString()}`}
        className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--ground)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors whitespace-nowrap"
      >
        <PhoneCall size={11} aria-hidden="true" />
        <span>Voice Call</span>
      </Link>
      <button
        type="button"
        onClick={() => void queueDockCall()}
        disabled={status === "busy"}
        title="Queue autonomous dock confirmation call"
        className="inline-flex items-center rounded border border-[var(--border)] bg-[var(--ground)] px-1.5 py-0.5 text-[11px] text-[var(--accent)] hover:bg-[var(--accent)]/10 transition-colors disabled:opacity-50"
      >
        {status === "sent" ? (
          <CheckCircle2 size={11} className="text-[var(--ok)]" aria-hidden="true" />
        ) : (
          <PhoneForwarded size={11} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
