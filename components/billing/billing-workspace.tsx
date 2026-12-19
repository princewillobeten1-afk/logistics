"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, CreditCard, Sparkles } from "lucide-react";
import type { PlanDefinition, PlanTier } from "@/lib/billing/plans";
import type { WorkspaceSubscriptionView } from "@/lib/billing/store";

export function BillingWorkspace({
  initialSubscription,
  plans,
  canAdmin,
}: {
  initialSubscription: WorkspaceSubscriptionView;
  plans: PlanDefinition[];
  canAdmin: boolean;
}) {
  const [sub, setSub] = useState<WorkspaceSubscriptionView>(initialSubscription);
  const [currencyMode, setCurrencyMode] = useState<"USD" | "NGN">("USD");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("Seasonal pause / no longer needed");

  async function handleCancelSubscription() {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/billing/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Cancellation failed.");
      if (data.subscription) setSub(data.subscription);
      setConfirmCancel(false);
      setNotice(data.note || "Subscription cancelled. You can reactivate any plan above at any time.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cancellation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function startCheckout(planTier: PlanTier, provider: "STRIPE" | "PAYSTACK") {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planTier, provider, activateSandbox: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Checkout failed.");
      if (data.mode === "LIVE" && data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      setNotice(`Sandbox checkout activated ${planTier} via ${provider}. Set ${provider}_SECRET_KEY on Render for live billing.`);
      const refreshRes = await fetch("/api/billing/subscription", { cache: "no-store" });
      const refreshed = await refreshRes.json();
      if (refreshed.ok) setSub(refreshed.subscription);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed.");
    } finally {
      setBusy(false);
    }
  }

  const trialDaysLeft = Math.max(
    0,
    Math.ceil((new Date(sub.trial_ends_at).getTime() - Date.now()) / 86400_000),
  );

  const warnings = [sub.limits.shipments.message, sub.limits.seats.message, sub.limits.aiRuns.message].filter(Boolean);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {warnings.length > 0 && (
        <div className="panel" style={{ padding: 14, borderColor: "#f59e0b", background: "rgba(245,158,11,0.08)", display: "grid", gap: 4, fontSize: 13 }}>
          {warnings.map((w, idx) => (
            <div key={idx} style={{ display: "flex", alignItems: "center", gap: 6, color: "#f59e0b" }}>
              <AlertTriangle size={14} /> {w}
            </div>
          ))}
        </div>
      )}

      {error && <div className="panel" style={{ padding: 12, borderColor: "#ef4444", color: "#ef4444", fontSize: 13 }}>{error}</div>}
      {notice && <div className="panel" style={{ padding: 12, borderColor: "#10b981", color: "#10b981", fontSize: 13 }}>{notice}</div>}

      <div className="panel" style={{ padding: 18, display: "grid", gap: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div>
            <div style={{ fontSize: 12, opacity: 0.7 }}>CURRENT WORKSPACE PLAN</div>
            <div style={{ fontSize: 22, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <Sparkles size={18} style={{ color: "#10b981" }} />
              {sub.plan_tier} · <span style={{ fontSize: 14, opacity: 0.8 }}>{sub.status}</span>
            </div>
            <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
              {sub.status === "TRIALING"
                ? `14-day free trial · ${trialDaysLeft} day(s) remaining`
                : sub.current_period_end
                  ? `Provider: ${sub.provider} · Renews ${new Date(sub.current_period_end).toLocaleDateString()}`
                  : `Provider: ${sub.provider}`}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className={`btn ${currencyMode === "USD" ? "btn-primary" : ""}`} onClick={() => setCurrencyMode("USD")}>
              USD (Stripe / Global)
            </button>
            <button type="button" className={`btn ${currencyMode === "NGN" ? "btn-primary" : ""}`} onClick={() => setCurrencyMode("NGN")}>
              NGN (Paystack / Africa)
            </button>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}>
          {[
            ["Shipments (this month)", sub.usage.shipmentsThisMonth, sub.monthly_shipment_limit, sub.limits.shipments.pct],
            ["Active Seats", sub.usage.activeSeats, sub.seat_limit, sub.limits.seats.pct],
            ["AI Agent Runs (month)", sub.usage.aiRunsThisMonth, sub.ai_run_limit, sub.limits.aiRuns.pct],
          ].map(([label, used, limit, pct]) => (
            <div key={String(label)} style={{ padding: 12, borderRadius: 6, border: "1px solid var(--border, #334155)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span style={{ opacity: 0.75 }}>{label}</span>
                <strong>{used} / {limit}</strong>
              </div>
              <div style={{ height: 6, borderRadius: 999, background: "var(--border, #1e293b)", marginTop: 8, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, Number(pct))}%`,
                    background: Number(pct) >= 100 ? "#ef4444" : Number(pct) >= 80 ? "#f59e0b" : "#10b981",
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
        {plans.map((p) => {
          const isCurrent = sub.plan_tier === p.tier && sub.status === "ACTIVE";
          return (
            <div key={p.tier} className="panel" style={{ padding: 20, display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14, borderColor: p.tier === "GROWTH" ? "#10b981" : undefined }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 18 }}>{p.name}</div>
                <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>{p.tagline}</div>
                <div style={{ fontSize: 28, fontWeight: 800, marginTop: 12 }}>
                  {currencyMode === "USD" ? `$${p.priceUsdMonthly.toLocaleString()}` : `₦${p.priceNgnMonthly.toLocaleString()}`}
                  <span style={{ fontSize: 13, fontWeight: 400, opacity: 0.7 }}> / mo</span>
                </div>
                <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>{p.onboardingNote}</div>
                <ul style={{ listStyle: "none", padding: 0, margin: "14px 0 0", display: "grid", gap: 6, fontSize: 13 }}>
                  {p.highlights.map((h) => (
                    <li key={h} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <CheckCircle2 size={13} style={{ color: "#10b981", flexShrink: 0 }} /> {h}
                    </li>
                  ))}
                </ul>
              </div>
              {canAdmin && (
                <button
                  type="button"
                  className={`btn ${isCurrent ? "" : "btn-primary"}`}
                  disabled={busy || isCurrent}
                  onClick={() => startCheckout(p.tier, currencyMode === "NGN" ? "PAYSTACK" : "STRIPE")}
                  style={{ display: "inline-flex", justifyContent: "center", alignItems: "center", gap: 6 }}
                >
                  <CreditCard size={14} />
                  {isCurrent
                    ? "Current Active Plan"
                    : currencyMode === "NGN"
                      ? `Pay with Paystack (₦${p.priceNgnMonthly.toLocaleString()})`
                      : `Subscribe with Stripe ($${p.priceUsdMonthly})`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {canAdmin && sub.status !== "CANCELLED" && (
        <div className="panel" style={{ padding: 18, borderColor: "rgba(239,68,68,0.35)", display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14, color: "#ef4444" }}>Cancel Subscription</div>
              <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>
                Stops recurring billing immediately. Your historical shipments, invoices, and audit logs remain safely stored, and you can reactivate any plan at any time.
              </div>
            </div>
            {!confirmCancel && (
              <button
                type="button"
                className="btn"
                style={{ borderColor: "#ef4444", color: "#ef4444" }}
                onClick={() => setConfirmCancel(true)}
              >
                Cancel Subscription
              </button>
            )}
          </div>

          {confirmCancel && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--border, #334155)" }}>
              <select className="input" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)}>
                <option value="Seasonal pause / no longer needed">Seasonal pause / no longer needed</option>
                <option value="Too expensive for current volume">Too expensive for current volume</option>
                <option value="Missing required integration or feature">Missing required integration or feature</option>
                <option value="Switching to another provider">Switching to another provider</option>
                <option value="Other">Other</option>
              </select>
              <button
                type="button"
                className="btn"
                disabled={busy}
                style={{ background: "#dc2626", color: "#fff", borderColor: "#dc2626" }}
                onClick={handleCancelSubscription}
              >
                {busy ? "Cancelling..." : "Confirm Cancellation"}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setConfirmCancel(false)}>
                Keep Plan
              </button>
            </div>
          )}
        </div>
      )}

      <div style={{ fontSize: 12, opacity: 0.7, textAlign: "center", paddingTop: 4 }}>
        <Link href="/terms">Terms of Service</Link> · <Link href="/privacy">Privacy Policy</Link> · <Link href="/refunds">Refund &amp; Cancellation Policy</Link>
      </div>
    </div>
  );
}
