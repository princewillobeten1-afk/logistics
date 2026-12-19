import { Offline } from "@/app/components";
import { BillingWorkspace } from "@/components/billing/billing-workspace";
import { currentUser, may } from "@/lib/auth";
import { PLAN_CATALOG } from "@/lib/billing/plans";
import { getWorkspaceSubscriptionWithUsage } from "@/lib/billing/store";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  const user = await currentUser();
  if (!user) return null;

  try {
    const subscription = await getWorkspaceSubscriptionWithUsage(user.orgId);
    return (
      <>
        <div className="page-head">
          <h1>Billing &amp; Subscription</h1>
          <p>
            Manage your LogisOps workspace plan via Stripe (Global USD) or Paystack (Nigeria/Africa NGN)
            with a 14-day free trial and live usage metering.
          </p>
        </div>
        <BillingWorkspace
          initialSubscription={subscription}
          plans={Object.values(PLAN_CATALOG)}
          canAdmin={may(user.role, "ADMINISTER")}
        />
      </>
    );
  } catch (err) {
    return (
      <>
        <div className="page-head"><h1>Billing &amp; Subscription</h1></div>
        <Offline error={err instanceof Error ? err.message : String(err)} />
      </>
    );
  }
}
