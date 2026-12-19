import { queryAs } from "@/lib/db";
import { getInvoiceById } from "@/lib/finance/store";
import { resolveExternalApiKey } from "./vault";

export async function generateArInvoicePaymentLink(
  orgId: string,
  input: { invoiceId: string; provider: "PAYSTACK" | "STRIPE"; customerEmail: string; baseUrl: string },
): Promise<{ url: string; mode: "LIVE" | "SANDBOX"; provider: "PAYSTACK" | "STRIPE" }> {
  const inv = await getInvoiceById(orgId, input.invoiceId);
  if (!inv) throw new Error("Invoice not found.");
  if (inv.direction !== "RECEIVABLE") throw new Error("Payment links are only generated for customer Receivable (AR) invoices.");
  const balanceMinor = Math.max(0, inv.amount_minor - inv.amount_paid_minor);
  if (balanceMinor <= 0) throw new Error("Invoice is already paid in full.");

  const { apiKey } = await resolveExternalApiKey(orgId, input.provider);
  let url = "";
  let mode: "LIVE" | "SANDBOX" = "SANDBOX";

  if (!apiKey) {
    url = `${input.baseUrl.replace(/\/+$/, "")}/finance/invoices/${inv.id}/print?pay_sandbox=${input.provider.toLowerCase()}`;
  } else if (input.provider === "PAYSTACK") {
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: input.customerEmail,
        amount: balanceMinor,
        currency: inv.currency,
        reference: `INV-${inv.number || inv.id.slice(0, 8)}-${Date.now()}`,
        callback_url: `${input.baseUrl.replace(/\/+$/, "")}/finance`,
        metadata: { kind: "ar_invoice", invoice_id: inv.id, org_id: orgId },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as { status?: boolean; message?: string; data?: { authorization_url?: string } };
    if (!res.ok || !data.status || !data.data?.authorization_url) {
      throw new Error(data.message || `Paystack link failed (${res.status})`);
    }
    url = data.data.authorization_url;
    mode = "LIVE";
  } else {
    const form = new URLSearchParams();
    form.set("mode", "payment");
    form.set("customer_email", input.customerEmail);
    form.set("success_url", `${input.baseUrl.replace(/\/+$/, "")}/finance?paid=${inv.id}`);
    form.set("cancel_url", `${input.baseUrl.replace(/\/+$/, "")}/finance`);
    form.set("metadata[kind]", "ar_invoice");
    form.set("metadata[invoice_id]", inv.id);
    form.set("metadata[org_id]", orgId);
    form.set("line_items[0][quantity]", "1");
    form.set("line_items[0][price_data][currency]", inv.currency.toLowerCase());
    form.set("line_items[0][price_data][unit_amount]", String(balanceMinor));
    form.set("line_items[0][price_data][product_data][name]", `Freight Invoice ${inv.number || inv.id.slice(0, 8)}`);

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as { url?: string; error?: { message?: string } };
    if (!res.ok || !data.url) throw new Error(data.error?.message || `Stripe link failed (${res.status})`);
    url = data.url;
    mode = "LIVE";
  }

  await queryAs(
    orgId,
    `UPDATE public.invoices SET payment_link_url = $2, payment_link_provider = $3 WHERE id = $1`,
    [inv.id, url, input.provider],
  );

  return { url, mode, provider: input.provider };
}
