import { NextRequest, NextResponse } from "next/server";
import { verifyPaystackSignature } from "@/lib/billing/providers";
import { activateSubscriptionFromWebhook } from "@/lib/billing/store";
import { PLAN_CATALOG, type PlanTier } from "@/lib/billing/plans";
import { systemIdentityQuery } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const secret = process.env.PAYSTACK_WEBHOOK_SECRET?.trim() || process.env.PAYSTACK_SECRET_KEY?.trim() || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "Paystack webhook secret not configured." }, { status: 503 });
  }
  const sig = req.headers.get("x-paystack-signature");
  if (!verifyPaystackSignature(rawBody, sig, secret)) {
    return NextResponse.json({ ok: false, error: "Invalid Paystack signature." }, { status: 401 });
  }

  const payload = JSON.parse(rawBody) as {
    event?: string;
    data?: {
      reference?: string;
      amount?: number;
      currency?: string;
      customer?: { customer_code?: string };
      metadata?: { kind?: string; org_id?: string; plan_tier?: string; invoice_id?: string };
    };
  };

  if (payload.event === "charge.success" && payload.data?.metadata) {
    const meta = payload.data.metadata;
    if (meta.kind === "saas_subscription" && meta.org_id && meta.plan_tier && meta.plan_tier in PLAN_CATALOG) {
      await activateSubscriptionFromWebhook({
        orgId: meta.org_id,
        planTier: meta.plan_tier as PlanTier,
        provider: "PAYSTACK",
        currency: payload.data.currency || "NGN",
        providerCustomerId: payload.data.customer?.customer_code ?? null,
        providerSubscriptionId: payload.data.reference ?? null,
      });
    } else if (meta.kind === "ar_invoice" && meta.invoice_id) {
      await systemIdentityQuery(
        `UPDATE public.invoices
            SET amount_paid_minor = amount_minor,
                state = 'PAID',
                paid_at = COALESCE(paid_at, now()),
                payment_method = 'PAYSTACK',
                payment_reference = $2
          WHERE id = $1`,
        [meta.invoice_id, payload.data.reference ?? null],
      );
    }
  }

  if (payload.event === "subscription.disable" && payload.data?.reference) {
    await systemIdentityQuery(
      `UPDATE public.workspace_subscriptions SET status = 'CANCELLED' WHERE provider = 'PAYSTACK' AND provider_subscription_id = $1`,
      [payload.data.reference],
    );
  }

  return NextResponse.json({ ok: true });
}
