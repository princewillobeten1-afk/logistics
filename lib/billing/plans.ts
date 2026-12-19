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
  onboardingNote: string;
  monthlyShipmentLimit: number;
  seatLimit: number;
  aiRunLimit: number;
  highlights: string[];
}

export const TRIAL_LIMITS = {
  monthlyShipmentLimit: 50,
  seatLimit: 3,
  aiRunLimit: 200,
} as const;

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  STARTER: {
    tier: "STARTER",
    name: "Starter",
    tagline: "For growing couriers, brokers, and regional fleets",
    priceUsdMonthly: 99,
    priceNgnMonthly: 120_000,
    onboardingNote: "Self-serve setup ($0)",
    monthlyShipmentLimit: 300,
    seatLimit: 5,
    aiRunLimit: 1_000,
    highlights: [
      "Up to 300 shipments / month",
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
    priceNgnMonthly: 360_000,
    onboardingNote: "$500 guided setup (waived on annual)",
    monthlyShipmentLimit: 2_000,
    seatLimit: 20,
    aiRunLimit: 5_000,
    highlights: [
      "Up to 2,000 shipments / month",
      "20 team seats · 5,000 AI agent runs",
      "WMS Bins & Wave Picking, Backhaul Matcher & Cutoff Clocks",
      "Anti-Double-Brokering KYC, FMCSA & Live Carrier Aggregators",
    ],
  },
  ENTERPRISE: {
    tier: "ENTERPRISE",
    name: "Enterprise",
    tagline: "For high-volume national & global supply chain networks",
    priceUsdMonthly: 1_499,
    priceNgnMonthly: 1_800_000,
    onboardingNote: "Starting at $1,499/mo · $2,500+ ERP/EDI onboarding",
    monthlyShipmentLimit: 15_000,
    seatLimit: 100,
    aiRunLimit: 25_000,
    highlights: [
      "Up to 15,000 shipments / month (custom overage & SLA)",
      "100 seats · 25,000 AI agent runs (BYO-LLM option above)",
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
