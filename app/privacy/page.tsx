import Link from "next/link";

export const metadata = {
  title: "Privacy Policy — LogisOps",
  description: "How LogisOps collects, isolates, stores, and protects customer and logistics operational data.",
};

export default function PrivacyPage() {
  return (
    <main style={{ maxWidth: 820, margin: "48px auto", padding: "0 20px 64px", lineHeight: 1.7 }}>
      <div style={{ marginBottom: 24, fontSize: 13 }}>
        <Link href="/">← Back to LogisOps</Link> · <Link href="/terms">Terms of Service</Link> · <Link href="/refunds">Refund &amp; Cancellation Policy</Link>
      </div>
      <h1 style={{ fontSize: 30, marginBottom: 6 }}>Privacy Policy</h1>
      <p style={{ opacity: 0.7, fontSize: 13, marginBottom: 28 }}>Effective Date: December 19, 2026</p>

      <section style={{ display: "grid", gap: 18, fontSize: 14 }}>
        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>1. Data We Collect</h2>
          <p>
            We collect account registration details (name, work email, organization name), operational logistics data you enter or sync (orders, shipments, origin/destination addresses, carrier records, invoices, ePOD photos/signatures, and driver GPS pings when shared), and payment metadata from Stripe or Paystack (we never store full credit card numbers on our servers).
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>2. Multi-Tenant Isolation &amp; Encryption</h2>
          <p>
            Every workspace&apos;s operational data is isolated in PostgreSQL using enforced Row-Level Security (FORCE RLS). Third-party API keys and webhook secrets stored in your workspace vault are encrypted at rest. Public shipment tracking pages (/track/[reference]) expose only sanitized milestone fields and never disclose internal buy rates, margins, or customer emails/phone numbers.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>3. Subprocessors &amp; Integrations</h2>
          <p>
            To deliver the service, LogisOps uses vetted infrastructure subprocessors including Supabase (PostgreSQL &amp; object storage), Render (application hosting), Redis Cloud (caching &amp; rate limiting), Google/Gemini AI (agent orchestration), Stripe &amp; Paystack (billing), and any third-party logistics APIs you explicitly connect in /integrations.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>4. Data Retention &amp; Your Rights</h2>
          <p>
            We retain operational records while your workspace is active and for statutory audit periods where required. Under applicable privacy frameworks (including GDPR and NDPR), you may request access, correction, export, or deletion of your personal data by emailing <strong>privacy@logisops.com</strong>.
          </p>
        </div>

        <div>
          <h2 style={{ fontSize: 18, marginBottom: 6 }}>5. Cookies &amp; Security Logs</h2>
          <p>
            We use strictly necessary HTTP-only session cookies for authentication and security audit logs to prevent cross-tenant access, replay attacks, and unauthorized mutations.
          </p>
        </div>
      </section>
    </main>
  );
}
