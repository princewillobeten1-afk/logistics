import Link from "next/link";

export const metadata = {
  title: "Terms of Service — LogisOps",
  description: "Terms of Service governing access to the LogisOps AI Logistics Control Tower SaaS platform.",
};

export default function TermsPage() {
  return (
    <main style={{ maxWidth: 820, margin: "48px auto", padding: "0 20px 64px", lineHeight: 1.7 }}>
      <div style={{ marginBottom: 24, fontSize: 13 }}>
        <Link href="/">← Back to LogisOps</Link> · <Link href="/privacy">Privacy Policy</Link> · <Link href="/refunds">Refund &amp; Cancellation Policy</Link>
      </div>
      <h1 style={{ fontSize: 30, marginBottom: 6 }}>Terms of Service</h1>
      <p style={{ opacity: 0.7, fontSize: 13, marginBottom: 28 }}>Effective Date: December 19, 2026</p>

      <section style={{ display: "grid", gap: 18, fontSize: 14 }}>
        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>1. Scope of Service</h2>
          <p>
            LogisOps (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;the Platform&rdquo;) provides a multi-tenant software-as-a-service (SaaS) logistics control tower, order intake, transportation planning, warehouse dispatch, electronic proof-of-delivery (ePOD), freight audit, and AI workflow orchestration platform. LogisOps is a technology provider — we are not a licensed motor carrier, freight broker, ocean carrier, customs broker, or cargo insurer.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>2. Accounts, Workspaces &amp; Security</h2>
          <p>
            You are responsible for maintaining the confidentiality of workspace credentials, API keys, and driver magic links generated in your account. Each workspace is logically isolated via PostgreSQL Row-Level Security (RLS). You must promptly notify us of any unauthorized access.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>3. Subscriptions, Free Trials &amp; Billing</h2>
          <p>
            New workspaces receive a 14-day free trial subject to published trial usage caps (50 shipments, 3 seats, 200 AI agent runs). Paid subscriptions (Starter, Growth, Enterprise) renew monthly or annually via Stripe (USD) or Paystack (NGN) unless cancelled in advance. Third-party pass-through charges (such as carrier postage, Twilio voice minutes, WhatsApp Business fees, or external ELD/API subscriptions connected via your own keys) are billed directly by those third parties.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>4. Acceptable Use &amp; Regulatory Compliance</h2>
          <p>
            You agree not to use LogisOps for unlawful cargo, unauthorized double brokering, sanctions evasion, or abusive automated scraping. You remain solely responsible for verifying statutory transport documentation (including Bills of Lading, HS codes, Incoterms, Hazmat declarations, SOLAS VGM, ISF 10+2, and carrier insurance certificates) before physical dispatch.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>5. AI-Assisted Recommendations &amp; Human Oversight</h2>
          <p>
            AI agents automate routine intake, planning, and audit checks within your configured workspace policies. High-impact actions (carrier spend above cap, carrier compliance holds, and payout overrides) require explicit human approval. You are responsible for reviewing approvals and maintaining accurate business policies.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>6. Limitation of Liability</h2>
          <p>
            To the maximum extent permitted by law, LogisOps is provided &ldquo;as is&rdquo; and our aggregate liability for any claim arising out of these Terms is limited to the subscription fees actually paid by you to LogisOps during the three (3) months preceding the event giving rise to the claim. We are not liable for physical cargo loss, damage, delay, demurrage, detention, or customs penalties.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>7. Contact</h2>
          <p>
            Questions regarding these Terms may be directed to our operations &amp; legal desk via the in-app support widget or at <strong>support@logisops.com</strong>.
          </p>
        </div>
      </section>
    </main>
  );
}
