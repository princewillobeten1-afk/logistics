import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { PLAN_CATALOG } from "@/lib/billing/plans";
import { getWorkspaceSubscriptionWithUsage } from "@/lib/billing/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const subscription = await getWorkspaceSubscriptionWithUsage(user.orgId);
  return NextResponse.json({
    ok: true,
    subscription,
    plans: Object.values(PLAN_CATALOG),
    providersConfigured: {
      paystack: Boolean(process.env.PAYSTACK_SECRET_KEY?.trim()),
      stripe: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
    },
  });
}
