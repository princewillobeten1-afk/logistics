import { NextRequest, NextResponse } from "next/server";
import { verifyStripeSignature } from "@/lib/billing/providers";
import { activateSubscriptionFromWebhook } from "@/lib/billing/store";
import { PLAN_CATALOG, type PlanTier } from "@/lib/billing/plans";
import { systemIdentityQuery } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "Stripe webhook secret not configured." }, { status: 503 });
  }
  const sig = req.headers.get("stripe-signature");
  if (!verifyStripeSignature(rawBody, sig, secret)) {
    return NextResponse.json({ ok: false, error: "Invalid Stripe signature." }, { status: 401 });
  }

  const event = JSON.parse(rawBody) as {
    type?: string;
    data?: {
      object?: {
        id?: string;
        customer?: string;
        subscription?: string;
        currency?: string;
        metadata?: { kind?: string; org_id?: string; plan_tier?: string; invoice_id?: string };
      };
    };
  };

  if (event.type === "checkout.session.completed" && event.data?.object?.metadata) {
    const obj = event.data.object;
    const meta = obj.metadata!;
    if (meta.kind === "saas_subscription" && meta.org_id && meta.plan_tier && meta.plan_tier in PLAN_CATALOG) {
      await activateSubscriptionFromWebhook({
        orgId: meta.org_id,
        planTier: meta.plan_tier as PlanTier,
        provider: "STRIPE",
        currency: (obj.currency || "USD").toUpperCase(),
        providerCustomerId: obj.customer ?? null,
        providerSubscriptionId: obj.subscription ?? obj.id ?? null,
      });
    } else if (meta.kind === "ar_invoice" && meta.invoice_id) {
      await systemIdentityQuery(
        `UPDATE public.invoices
            SET amount_paid_minor = amount_minor,
                state = 'PAID',
                paid_at = COALESCE(paid_at, now()),
                payment_method = 'STRIPE',
                payment_reference = $2
          WHERE id = $1`,
        [meta.invoice_id, obj.id ?? null],
      );
    }
  }

  if (event.type === "customer.subscription.deleted" && event.data?.object?.id) {
    await systemIdentityQuery(
      `UPDATE public.workspace_subscriptions SET status = 'CANCELLED' WHERE provider = 'STRIPE' AND provider_subscription_id = $1`,
      [event.data.object.id],
    );
  }

  return NextResponse.json({ ok: true });
}
