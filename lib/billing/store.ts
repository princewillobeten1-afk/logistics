import { queryAs, systemIdentityQuery } from "@/lib/db";
import { cancelProviderSubscription } from "./providers";
import {
  evaluateSoftLimit,
  PLAN_CATALOG,
  TRIAL_LIMITS,
  type BillingProvider,
  type LimitState,
  type PlanTier,
  type SubscriptionStatus,
} from "./plans";

export interface WorkspaceSubscriptionView {
  org_id: string;
  plan_tier: PlanTier;
  status: SubscriptionStatus;
  provider: BillingProvider;
  billing_currency: string;
  trial_ends_at: string;
  current_period_end: string | null;
  monthly_shipment_limit: number;
  seat_limit: number;
  ai_run_limit: number;
  usage: {
    shipmentsThisMonth: number;
    activeSeats: number;
    aiRunsThisMonth: number;
  };
  limits: {
    shipments: { state: LimitState; pct: number; message: string | null };
    seats: { state: LimitState; pct: number; message: string | null };
    aiRuns: { state: LimitState; pct: number; message: string | null };
  };
}

export async function getWorkspaceSubscriptionWithUsage(
  orgId: string,
): Promise<WorkspaceSubscriptionView> {
  // Auto-provision 14-day free trial row with safe trial caps (50 shipments / 3 seats / 200 AI runs)
  await queryAs(
    orgId,
    `INSERT INTO public.workspace_subscriptions (
       org_id, plan_tier, status, provider, billing_currency,
       monthly_shipment_limit, seat_limit, ai_run_limit
     ) VALUES ($1, 'STARTER', 'TRIALING', 'MANUAL', 'USD', $2, $3, $4)
     ON CONFLICT (org_id) DO NOTHING`,
    [orgId, TRIAL_LIMITS.monthlyShipmentLimit, TRIAL_LIMITS.seatLimit, TRIAL_LIMITS.aiRunLimit],
  );

  const [subRows, shipRows, seatRows, aiRows] = await Promise.all([
    queryAs<Record<string, unknown>>(
      orgId,
      `SELECT * FROM public.workspace_subscriptions WHERE org_id = $1 LIMIT 1`,
      [orgId],
    ),
    queryAs<{ c: string }>(
      orgId,
      `SELECT COUNT(*)::text AS c FROM public.shipments WHERE created_at >= date_trunc('month', now())`,
    ).catch(() => [{ c: "0" }]),
    queryAs<{ c: string }>(
      orgId,
      `SELECT COUNT(*)::text AS c FROM public.users WHERE org_id = $1 AND active = true`,
      [orgId],
    ).catch(() => [{ c: "1" }]),
    queryAs<{ c: string }>(
      orgId,
      `SELECT COUNT(*)::text AS c FROM public.agent_runs WHERE created_at >= date_trunc('month', now())`,
    ).catch(() => [{ c: "0" }]),
  ]);

  const r = subRows[0] ?? {};
  const planTier = (String(r.plan_tier ?? "STARTER").toUpperCase() as PlanTier);
  const status = (String(r.status ?? "TRIALING").toUpperCase() as SubscriptionStatus);
  const provider = (String(r.provider ?? "MANUAL").toUpperCase() as BillingProvider);
  const trialEndsAt = r.trial_ends_at
    ? new Date(String(r.trial_ends_at)).toISOString()
    : new Date(Date.now() + 14 * 86400_000).toISOString();
  const currentPeriodEnd = r.current_period_end ? new Date(String(r.current_period_end)).toISOString() : null;
  const isTrial = status === "TRIALING";
  const monthlyShipmentLimit = isTrial
    ? Math.min(Number(r.monthly_shipment_limit ?? TRIAL_LIMITS.monthlyShipmentLimit), TRIAL_LIMITS.monthlyShipmentLimit)
    : Number(r.monthly_shipment_limit ?? PLAN_CATALOG[planTier].monthlyShipmentLimit);
  const seatLimit = isTrial
    ? Math.min(Number(r.seat_limit ?? TRIAL_LIMITS.seatLimit), TRIAL_LIMITS.seatLimit)
    : Number(r.seat_limit ?? PLAN_CATALOG[planTier].seatLimit);
  const aiRunLimit = isTrial
    ? Math.min(Number(r.ai_run_limit ?? TRIAL_LIMITS.aiRunLimit), TRIAL_LIMITS.aiRunLimit)
    : Number(r.ai_run_limit ?? PLAN_CATALOG[planTier].aiRunLimit);

  const shipmentsThisMonth = Number(shipRows[0]?.c ?? 0);
  const activeSeats = Number(seatRows[0]?.c ?? 1);
  const aiRunsThisMonth = Number(aiRows[0]?.c ?? 0);

  return {
    org_id: orgId,
    plan_tier: planTier,
    status,
    provider,
    billing_currency: String(r.billing_currency ?? "USD").trim(),
    trial_ends_at: trialEndsAt,
    current_period_end: currentPeriodEnd,
    monthly_shipment_limit: monthlyShipmentLimit,
    seat_limit: seatLimit,
    ai_run_limit: aiRunLimit,
    usage: { shipmentsThisMonth, activeSeats, aiRunsThisMonth },
    limits: {
      shipments: evaluateSoftLimit({ used: shipmentsThisMonth, limit: monthlyShipmentLimit, status, trialEndsAt }),
      seats: evaluateSoftLimit({ used: activeSeats, limit: seatLimit, status, trialEndsAt }),
      aiRuns: evaluateSoftLimit({ used: aiRunsThisMonth, limit: aiRunLimit, status, trialEndsAt }),
    },
  };
}

export async function cancelWorkspaceSubscription(
  orgId: string,
  input?: { reason?: string | null },
): Promise<{ subscription: WorkspaceSubscriptionView; note: string }> {
  const rows = await queryAs<{
    provider: string;
    provider_subscription_id: string | null;
    status: string;
  }>(
    orgId,
    `SELECT provider, provider_subscription_id, status FROM public.workspace_subscriptions WHERE org_id = $1 LIMIT 1`,
    [orgId],
  );
  const current = rows[0];
  if (current?.status === "CANCELLED") {
    return {
      subscription: await getWorkspaceSubscriptionWithUsage(orgId),
      note: "Subscription is already cancelled.",
    };
  }

  const provider = (String(current?.provider ?? "MANUAL").toUpperCase() as BillingProvider);
  const provResult = await cancelProviderSubscription({
    provider,
    providerSubscriptionId: current?.provider_subscription_id ?? null,
  });

  await queryAs(
    orgId,
    `UPDATE public.workspace_subscriptions SET status = 'CANCELLED' WHERE org_id = $1`,
    [orgId],
  );

  // Best-effort audit entry if audit_logs exists
  if (input?.reason) {
    await queryAs(
      orgId,
      `INSERT INTO public.audit_logs (org_id, action, entity_type, detail)
       VALUES ($1, 'billing.subscription_cancelled', 'workspace_subscription', $2)`,
      [orgId, input.reason.slice(0, 300)],
    ).catch(() => {});
  }

  const subscription = await getWorkspaceSubscriptionWithUsage(orgId);
  return { subscription, note: provResult.note };
}

export async function activateSubscriptionFromWebhook(input: {
  orgId: string;
  planTier: PlanTier;
  provider: BillingProvider;
  currency: string;
  providerCustomerId?: string | null;
  providerSubscriptionId?: string | null;
}): Promise<void> {
  const def = PLAN_CATALOG[input.planTier] ?? PLAN_CATALOG.STARTER;
  const nextPeriodEnd = new Date(Date.now() + 30 * 86400_000).toISOString();
  await systemIdentityQuery(
    `INSERT INTO public.workspace_subscriptions (
       org_id, plan_tier, status, provider, billing_currency,
       provider_customer_id, provider_subscription_id, current_period_end,
       monthly_shipment_limit, seat_limit, ai_run_limit
     ) VALUES ($1,$2,'ACTIVE',$3,$4,$5,$6,$7::timestamptz,$8,$9,$10)
     ON CONFLICT (org_id) DO UPDATE SET
       plan_tier = EXCLUDED.plan_tier,
       status = 'ACTIVE',
       provider = EXCLUDED.provider,
       billing_currency = EXCLUDED.billing_currency,
       provider_customer_id = COALESCE(EXCLUDED.provider_customer_id, public.workspace_subscriptions.provider_customer_id),
       provider_subscription_id = COALESCE(EXCLUDED.provider_subscription_id, public.workspace_subscriptions.provider_subscription_id),
       current_period_end = EXCLUDED.current_period_end,
       monthly_shipment_limit = EXCLUDED.monthly_shipment_limit,
       seat_limit = EXCLUDED.seat_limit,
       ai_run_limit = EXCLUDED.ai_run_limit`,
    [
      input.orgId,
      def.tier,
      input.provider,
      input.currency.toUpperCase().slice(0, 3),
      input.providerCustomerId ?? null,
      input.providerSubscriptionId ?? null,
      nextPeriodEnd,
      def.monthlyShipmentLimit,
      def.seatLimit,
      def.aiRunLimit,
    ],
  );
}
