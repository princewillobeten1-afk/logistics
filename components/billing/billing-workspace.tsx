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
  const statusTone = sub.status === "ACTIVE" ? "ok" : sub.status === "TRIALING" ? "accent" : "crit";

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {warnings.length > 0 && (
        <div className="ui-alert" data-tone="warn" style={{ flexDirection: "column", alignItems: "flex-start", gap: 6 }}>
          {warnings.map((w, idx) => (
            <div key={idx} style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <AlertTriangle size={15} /> {w}
            </div>
          ))}
        </div>
      )}

      {error && <div className="ui-alert" data-tone="crit">{error}</div>}
      {notice && <div className="ui-alert" data-tone="ok">{notice}</div>}

      <div className="panel" style={{ padding: 22, display: "grid", gap: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
          <div>
            <div className="ui-kpi-label">Current Workspace Plan</div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 6 }}>
              <Sparkles size={20} style={{ color: "var(--accent)" }} />
              <span style={{ fontSize: 24, fontWeight: 700, letterSpacing: "-0.03em" }}>{sub.plan_tier}</span>
              <span className="ui-badge" data-tone={statusTone}>{sub.status}</span>
            </div>
            <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 4 }} suppressHydrationWarning>
              {sub.status === "TRIALING"
                ? `14-day free trial · ${Math.min(14, trialDaysLeft)} day(s) remaining`
                : sub.current_period_end
                  ? `Provider: ${sub.provider} · Renews ${new Date(sub.current_period_end).toLocaleDateString()}`
                  : `Provider: ${sub.provider}`}
            </div>
          </div>
          <div className="ui-tab-strip">
            <button type="button" className="ui-tab-btn" data-active={currencyMode === "USD"} onClick={() => setCurrencyMode("USD")}>
              USD · Stripe (Global)
            </button>
            <button type="button" className="ui-tab-btn" data-active={currencyMode === "NGN"} onClick={() => setCurrencyMode("NGN")}>
              NGN · Paystack (Africa)
            </button>
          </div>
        </div>

        <div className="ui-kpi-grid">
          {[
            ["Shipments (month)", sub.usage.shipmentsThisMonth, sub.monthly_shipment_limit, sub.limits.shipments.pct],
            ["Active Seats", sub.usage.activeSeats, sub.seat_limit, sub.limits.seats.pct],
            ["AI Agent Runs", sub.usage.aiRunsThisMonth, sub.ai_run_limit, sub.limits.aiRuns.pct],
          ].map(([label, used, limit, pct]) => (
            <div key={String(label)} className="ui-kpi-card" style={{ padding: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, alignItems: "center" }}>
                <span className="ui-kpi-label">{label}</span>
                <strong style={{ fontVariantNumeric: "tabular-nums", fontSize: 13 }}>{used} / {limit}</strong>
              </div>
              <div style={{ height: 7, borderRadius: 999, background: "var(--surface-alt)", marginTop: 10, overflow: "hidden", border: "1px solid var(--rule)" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, Number(pct))}%`,
                    borderRadius: 999,
                    transition: "width 320ms ease",
                    background:
                      Number(pct) >= 100
                        ? "var(--crit)"
                        : Number(pct) >= 80
                          ? "var(--warn)"
                          : "linear-gradient(90deg, var(--accent-solid), var(--accent))",
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(275px, 1fr))", gap: 16 }}>
        {plans.map((p) => {
          const isCurrent = sub.plan_tier === p.tier && sub.status === "ACTIVE";
          const isFeatured = p.tier === "GROWTH";
          return (
            <div key={p.tier} className="ui-pricing-card" data-featured={isFeatured}>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 19, letterSpacing: "-0.02em" }}>{p.name}</div>
                  {isFeatured && <span className="ui-badge" data-tone="accent">Most Popular</span>}
                </div>
                <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 4 }}>{p.tagline}</div>
                <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 16, fontVariantNumeric: "tabular-nums" }}>
                  {currencyMode === "USD" ? `$${p.priceUsdMonthly.toLocaleString()}` : `₦${p.priceNgnMonthly.toLocaleString()}`}
                  <span style={{ fontSize: 14, fontWeight: 400, color: "var(--ink-muted)" }}> / mo</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink-faint)", marginTop: 4 }}>{p.onboardingNote}</div>
                <ul style={{ listStyle: "none", padding: 0, margin: "18px 0 0", display: "grid", gap: 9, fontSize: 13.5 }}>
                  {p.highlights.map((h) => (
                    <li key={h} style={{ display: "flex", alignItems: "flex-start", gap: 8, color: "var(--ink)" }}>
                      <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0, marginTop: 3 }} />
                      <span>{h}</span>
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
                  style={{ width: "100%", padding: "11px 16px" }}
                >
                  <CreditCard size={15} />
                  {isCurrent
                    ? "Current Active Plan"
                    : currencyMode === "NGN"
                      ? `Pay with Paystack (₦${p.priceNgnMonthly.toLocaleString()})`
                      : `Subscribe with Stripe ($${p.priceUsdMonthly.toLocaleString()})`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {canAdmin && sub.status !== "CANCELLED" && (
        <div className="panel" style={{ padding: 20, borderColor: "var(--crit-border)", display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 15, color: "var(--crit)" }}>Cancel Subscription</div>
              <div style={{ fontSize: 13, color: "var(--ink-muted)", marginTop: 2 }}>
                Stops recurring billing immediately. Historical shipments, invoices, and audit logs remain preserved and you can reactivate anytime.
              </div>
            </div>
            {!confirmCancel && (
              <button
                type="button"
                className="btn"
                style={{ borderColor: "var(--crit-border)", color: "var(--crit)" }}
                onClick={() => setConfirmCancel(true)}
              >
                Cancel Subscription
              </button>
            )}
          </div>

          {confirmCancel && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", paddingTop: 12, borderTop: "1px solid var(--rule)" }}>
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

      <div style={{ fontSize: 12, color: "var(--ink-faint)", textAlign: "center", paddingTop: 4 }}>
        <Link href="/terms">Terms of Service</Link> · <Link href="/privacy">Privacy Policy</Link> · <Link href="/refunds">Refund &amp; Cancellation Policy</Link>
      </div>
    </div>
  );
}
