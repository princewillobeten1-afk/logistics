import Link from "next/link";

export const metadata = {
  title: "Refund & Cancellation Policy — LogisOps",
  description: "Self-serve cancellation, 14-day free trial, and refund terms for LogisOps subscriptions.",
};

export default function RefundsPage() {
  return (
    <main style={{ maxWidth: 820, margin: "48px auto", padding: "0 20px 64px", lineHeight: 1.7 }}>
      <div style={{ marginBottom: 24, fontSize: 13 }}>
        <Link href="/">← Back to LogisOps</Link> · <Link href="/terms">Terms of Service</Link> · <Link href="/privacy">Privacy Policy</Link>
      </div>
      <h1 style={{ fontSize: 30, marginBottom: 6 }}>Refund &amp; Cancellation Policy</h1>
      <p style={{ opacity: 0.7, fontSize: 13, marginBottom: 28 }}>Effective Date: December 19, 2026</p>

      <section style={{ display: "grid", gap: 18, fontSize: 14 }}>
        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>1. 14-Day Free Trial</h2>
          <p>
            Every new LogisOps workspace includes a 14-day free trial with no upfront charge, so your team can evaluate order intake, planning, dispatch, ePOD, and finance workflows before subscribing.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>2. Self-Serve Cancellation Anytime</h2>
          <p>
            Workspace Administrators can cancel their subscription at any time in two clicks from <strong>Settings / Billing &amp; Plan (/billing)</strong>. Cancellation stops future recurring Stripe or Paystack billing immediately. Your historical shipments, invoices, and audit logs remain preserved, and you may reactivate any plan at any time.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>3. Refund Eligibility</h2>
          <p>
            <strong>Monthly plans:</strong> Because we offer a 14-day free trial, monthly subscription charges are generally non-refundable once a billing cycle starts. However, if you were billed in error, experienced a duplicate charge, or cancel within 48 hours of an unintended renewal with no new usage, contact <strong>billing@logisops.com</strong> within 7 days for a prompt full refund.
          </p>
          <p style={{ marginTop: 8 }}>
            <strong>Annual plans:</strong> Eligible for a full refund within 14 days of initial purchase if onboarding has not yet commenced; thereafter, pro-rated credits or refunds are evaluated on a case-by-case basis.
          </p>
          <p style={{ marginTop: 8 }}>
            <strong>Implementation / Onboarding fees:</strong> Non-refundable once configuration or EDI/ERP integration work has begun.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>4. Processing Time</h2>
          <p>
            Approved refunds are issued back to the original payment method (Stripe card or Paystack bank/card) within 5–10 business days, depending on your bank or card issuer.
          </p>
        </div>
      </section>
    </main>
  );
}
