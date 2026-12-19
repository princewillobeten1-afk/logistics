import { createHmac, timingSafeEqual } from "node:crypto";
import { PLAN_CATALOG, type PlanTier } from "./plans";

export function verifyPaystackSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = createHmac("sha512", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signatureHeader.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyStripeSignature(
  rawBody: string,
  stripeSigHeader: string | null,
  webhookSecret: string,
  toleranceSeconds = 300,
): boolean {
  if (!stripeSigHeader || !webhookSecret) return false;
  const parts = stripeSigHeader.split(",").map((p) => p.trim());
  let timestamp = "";
  const v1Sigs: string[] = [];
  for (const part of parts) {
    const [k, v] = part.split("=");
    if (k === "t" && v) timestamp = v;
    if (k === "v1" && v) v1Sigs.push(v);
  }
  if (!timestamp || v1Sigs.length === 0) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > toleranceSeconds) {
    return false;
  }
  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = createHmac("sha256", webhookSecret).update(signedPayload, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  return v1Sigs.some((sig) => {
    const sigBuf = Buffer.from(sig.toLowerCase(), "utf8");
    return sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf);
  });
}

export async function createPaystackCheckout(input: {
  orgId: string;
  email: string;
  planTier: PlanTier;
  callbackUrl: string;
  secretKey?: string;
}): Promise<{ checkoutUrl: string; reference: string; mode: "LIVE" | "SANDBOX" }> {
  const plan = PLAN_CATALOG[input.planTier];
  const amountKobo = plan.priceNgnMonthly * 100;
  const reference = `LGOPS-${input.planTier}-${Date.now()}`;
  const key = input.secretKey?.trim() || process.env.PAYSTACK_SECRET_KEY?.trim();

  if (!key) {
    return {
      checkoutUrl: `${input.callbackUrl}?provider=paystack&plan=${input.planTier}&sandbox=1&ref=${encodeURIComponent(reference)}`,
      reference,
      mode: "SANDBOX",
    };
  }

  const res = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: input.email,
      amount: amountKobo,
      currency: "NGN",
      reference,
      callback_url: input.callbackUrl,
      metadata: {
        kind: "saas_subscription",
        org_id: input.orgId,
        plan_tier: input.planTier,
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as { status?: boolean; message?: string; data?: { authorization_url?: string; reference?: string } };
  if (!res.ok || !data.status || !data.data?.authorization_url) {
    throw new Error(data.message || `Paystack checkout failed (${res.status})`);
  }
  return {
    checkoutUrl: data.data.authorization_url,
    reference: data.data.reference || reference,
    mode: "LIVE",
  };
}

export async function createStripeCheckout(input: {
  orgId: string;
  email: string;
  planTier: PlanTier;
  successUrl: string;
  cancelUrl: string;
  secretKey?: string;
}): Promise<{ checkoutUrl: string; sessionId: string; mode: "LIVE" | "SANDBOX" }> {
  const plan = PLAN_CATALOG[input.planTier];
  const key = input.secretKey?.trim() || process.env.STRIPE_SECRET_KEY?.trim();

  if (!key) {
    const sessionId = `cs_sandbox_${Date.now()}`;
    return {
      checkoutUrl: `${input.successUrl}?provider=stripe&plan=${input.planTier}&sandbox=1&session=${sessionId}`,
      sessionId,
      mode: "SANDBOX",
    };
  }

  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("customer_email", input.email);
  form.set("success_url", `${input.successUrl}?provider=stripe&plan=${input.planTier}&session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", input.cancelUrl);
  form.set("metadata[kind]", "saas_subscription");
  form.set("metadata[org_id]", input.orgId);
  form.set("metadata[plan_tier]", input.planTier);
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price_data][currency]", "usd");
  form.set("line_items[0][price_data][unit_amount]", String(plan.priceUsdMonthly * 100));
  form.set("line_items[0][price_data][recurring][interval]", "month");
  form.set("line_items[0][price_data][product_data][name]", `LogisOps ${plan.name} Plan`);

  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json()) as { id?: string; url?: string; error?: { message?: string } };
  if (!res.ok || !data.url || !data.id) {
    throw new Error(data.error?.message || `Stripe checkout failed (${res.status})`);
  }
  return { checkoutUrl: data.url, sessionId: data.id, mode: "LIVE" };
}

export async function cancelProviderSubscription(input: {
  provider: "PAYSTACK" | "STRIPE" | "MANUAL";
  providerSubscriptionId?: string | null;
}): Promise<{ providerCancelled: boolean; mode: "LIVE" | "SANDBOX"; note: string }> {
  const subId = input.providerSubscriptionId?.trim();
  if (input.provider === "STRIPE") {
    const key = process.env.STRIPE_SECRET_KEY?.trim();
    if (!key || !subId || !subId.startsWith("sub_")) {
      return {
        providerCancelled: false,
        mode: "SANDBOX",
        note: "Cancelled locally in LogisOps (no live Stripe recurring sub_ ID attached).",
      };
    }
    const res = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(subId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok && res.status !== 404) {
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(data.error?.message || `Stripe cancellation failed (${res.status})`);
    }
    return { providerCancelled: true, mode: "LIVE", note: "Stripe recurring subscription cancelled." };
  }

  if (input.provider === "PAYSTACK") {
    const key = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!key || !subId || !subId.startsWith("SUB_")) {
      return {
        providerCancelled: false,
        mode: "SANDBOX",
        note: "Cancelled locally in LogisOps (no recurring Paystack SUB_ code to disable).",
      };
    }
    // Fetch email_token for subscription disable
    const getRes = await fetch(`https://api.paystack.co/subscription/${encodeURIComponent(subId)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(12_000),
    });
    const getData = (await getRes.json().catch(() => ({}))) as { data?: { email_token?: string } };
    const emailToken = getData.data?.email_token;
    if (emailToken) {
      await fetch("https://api.paystack.co/subscription/disable", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ code: subId, token: emailToken }),
        signal: AbortSignal.timeout(12_000),
      });
      return { providerCancelled: true, mode: "LIVE", note: "Paystack recurring subscription disabled." };
    }
    return { providerCancelled: false, mode: "LIVE", note: "Cancelled locally in LogisOps." };
  }

  return { providerCancelled: false, mode: "SANDBOX", note: "Trial / manual plan cancelled." };
}
