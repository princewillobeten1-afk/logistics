"use client";

import Link from "next/link";
import { useState } from "react";
import {
  CheckCircle2,
  PhoneCall,
  PhoneForwarded,
  ShieldAlert,
} from "lucide-react";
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
      counterpartyName:
        customerRef ||
        destinationContactName ||
        `${destinationCity} Consignee`,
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
    <div className="ws-card" style={{ marginBottom: "1rem" }}>
      <div className="ws-card-head">
        <div className="ws-card-title-group">
          <div className="ws-card-title">
            <PhoneCall size={15} strokeWidth={1.85} aria-hidden="true" />
            <span>Supply Chain Voice Agent</span>
          </div>
          <p className="ws-card-sub">
            Place autonomous calls or open pre-filled Live Call Studio for this
            shipment.
          </p>
        </div>

        <div className="ws-inline-actions">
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
              <div key={t.role} className="ws-inline-actions">
                <Link
                  href={`/voice-agent?${qs.toString()}`}
                  className="ws-btn ws-btn-sm"
                >
                  <PhoneCall size={12} aria-hidden="true" />
                  <span>{t.label}</span>
                </Link>
                <button
                  type="button"
                  disabled={busyRole === t.role}
                  onClick={() => void triggerQuickDispatch(t)}
                  title={`Queue autonomous ${t.role.toLowerCase()} call immediately`}
                  className="ws-btn ws-btn-sm"
                >
                  {busyRole === t.role ? (
                    <span>…</span>
                  ) : (
                    <PhoneForwarded size={12} aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {feedback ? (
        <div
          className="biz-notice"
          data-tone={feedback.tone === "ok" ? "ok" : "err"}
        >
          <div className="ws-card-head">
            <span className="ws-inline-actions">
              {feedback.tone === "warn" ? (
                <ShieldAlert size={13} aria-hidden="true" />
              ) : (
                <CheckCircle2 size={13} aria-hidden="true" />
              )}
              <span>{feedback.text}</span>
            </span>
            <Link href="/voice-agent?tab=queue" className="ws-doc-link">
              View in Voice Agent →
            </Link>
          </div>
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
    <div className="ws-inline-actions">
      <Link
        href={`/voice-agent?${qs.toString()}`}
        className="ws-btn ws-btn-sm"
      >
        <PhoneCall size={12} aria-hidden="true" />
        <span>Voice Call</span>
      </Link>
      <button
        type="button"
        onClick={() => void queueDockCall()}
        disabled={status === "busy"}
        title="Queue autonomous dock confirmation call"
        className="ws-btn ws-btn-sm"
      >
        {status === "sent" ? (
          <CheckCircle2 size={12} aria-hidden="true" />
        ) : (
          <PhoneForwarded size={12} aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
