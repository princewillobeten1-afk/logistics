import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { PLAN_CATALOG, type PlanTier } from "@/lib/billing/plans";
import { createPaystackCheckout, createStripeCheckout } from "@/lib/billing/providers";
import { activateSubscriptionFromWebhook } from "@/lib/billing/store";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Workspace Admin role required to manage billing." }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rawTier = String(body.planTier ?? "GROWTH").toUpperCase();
  const planTier: PlanTier = rawTier in PLAN_CATALOG ? (rawTier as PlanTier) : "GROWTH";
  const provider = String(body.provider ?? "STRIPE").toUpperCase() === "PAYSTACK" ? "PAYSTACK" : "STRIPE";
  const baseUrl = (process.env.APP_URL?.trim() || req.nextUrl.origin).replace(/\/+$/, "");

  try {
    if (provider === "PAYSTACK") {
      const out = await createPaystackCheckout({
        orgId: user.orgId,
        email: user.email,
        planTier,
        callbackUrl: `${baseUrl}/billing`,
      });
      if (out.mode === "SANDBOX" && body.activateSandbox === true) {
        await activateSubscriptionFromWebhook({
          orgId: user.orgId,
          planTier,
          provider: "PAYSTACK",
          currency: "NGN",
          providerSubscriptionId: out.reference,
        });
      }
      return NextResponse.json({ ok: true, provider, ...out });
    }

    const out = await createStripeCheckout({
      orgId: user.orgId,
      email: user.email,
      planTier,
      successUrl: `${baseUrl}/billing`,
      cancelUrl: `${baseUrl}/billing?cancelled=1`,
    });
    if (out.mode === "SANDBOX" && body.activateSandbox === true) {
      await activateSubscriptionFromWebhook({
        orgId: user.orgId,
        planTier,
        provider: "STRIPE",
        currency: "USD",
        providerSubscriptionId: out.sessionId,
      });
    }
    return NextResponse.json({ ok: true, provider, ...out });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Checkout initialization failed." },
      { status: 400 },
    );
  }
}
