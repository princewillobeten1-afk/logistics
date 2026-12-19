export type PlanTier = "STARTER" | "GROWTH" | "ENTERPRISE";
export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELLED";
export type BillingProvider = "PAYSTACK" | "STRIPE" | "MANUAL";
export type LimitState = "OK" | "SOFT_WARN_80" | "SOFT_EXCEEDED" | "HARD_LOCKED";

export interface PlanDefinition {
  tier: PlanTier;
  name: string;
  tagline: string;
  priceUsdMonthly: number;
  priceNgnMonthly: number;
  monthlyShipmentLimit: number;
  seatLimit: number;
  aiRunLimit: number;
  highlights: string[];
}

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  STARTER: {
    tier: "STARTER",
    name: "Starter",
    tagline: "For growing couriers, brokers, and regional fleets",
    priceUsdMonthly: 99,
    priceNgnMonthly: 149_000,
    monthlyShipmentLimit: 250,
    seatLimit: 5,
    aiRunLimit: 1_000,
    highlights: [
      "Up to 250 shipments / month",
      "5 team seats · 1,000 AI agent runs",
      "Printable 4×6 labels, eBOL, Driver ePOD & Public Tracking",
      "Invoicing, COD Ledger & 3-Way FAP Audit",
    ],
  },
  GROWTH: {
    tier: "GROWTH",
    name: "Growth",
    tagline: "For multi-branch 3PLs, forwarders, and mid-market operators",
    priceUsdMonthly: 299,
    priceNgnMonthly: 449_000,
    monthlyShipmentLimit: 2_500,
    seatLimit: 25,
    aiRunLimit: 10_000,
    highlights: [
      "Up to 2,500 shipments / month",
      "25 team seats · 10,000 AI agent runs",
      "WMS Bins & Wave Picking, Backhaul Matcher & Cutoff Clocks",
      "Anti-Double-Brokering KYC, FMCSA & Live Carrier Aggregators",
    ],
  },
  ENTERPRISE: {
    tier: "ENTERPRISE",
    name: "Enterprise",
    tagline: "For high-volume national & global supply chain networks",
    priceUsdMonthly: 899,
    priceNgnMonthly: 1_350_000,
    monthlyShipmentLimit: 50_000,
    seatLimit: 250,
    aiRunLimit: 100_000,
    highlights: [
      "Up to 50,000 shipments / month (custom SLA available)",
      "250 seats · 100,000 AI agent runs",
      "ASC X12 EDI (204/214/210/856/940/945) & ELD Telematics",
      "Dedicated 24/7 worker priority & custom ERP connectors",
    ],
  },
};

export function evaluateSoftLimit(input: {
  used: number;
  limit: number;
  status: SubscriptionStatus;
  trialEndsAt?: string | null;
  nowMs?: number;
}): { state: LimitState; pct: number; message: string | null } {
  const now = input.nowMs ?? Date.now();
  const trialExpired =
    input.status === "TRIALING" &&
    Boolean(input.trialEndsAt) &&
    new Date(input.trialEndsAt!).getTime() < now;

  if (input.status === "CANCELLED" || trialExpired) {
    return {
      state: "HARD_LOCKED",
      pct: 100,
      message: trialExpired
        ? "Your 14-day free trial has ended. Upgrade on /billing to restore full capacity."
        : "Subscription is cancelled. Reactivate on /billing.",
    };
  }

  const pct = input.limit > 0 ? Math.round((input.used / input.limit) * 100) : 0;
  if (input.used >= input.limit) {
    return {
      state: "SOFT_EXCEEDED",
      pct,
      message: `Monthly limit reached (${input.used}/${input.limit}). Soft grace window active — upgrade on /billing to avoid throttling.`,
    };
  }
  if (pct >= 80) {
    return {
      state: "SOFT_WARN_80",
      pct,
      message: `Approaching plan limit (${pct}% used: ${input.used}/${input.limit}).`,
    };
  }
  return { state: "OK", pct, message: null };
}
