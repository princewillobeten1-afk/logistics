import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { resolvePostAuthRedirect } from "@/lib/qa/admin-guard";
import { SignUpForm } from "./form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your workspace · LogisOps" };

export default async function SignUpPage() {
  const user = await currentUser();
  if (user) {
    redirect(resolvePostAuthRedirect(user, "/"));
  }
  return (
    <main className="auth-page">
      <div className="auth-shell">
        <aside className="auth-showcase" aria-label="Workspace features">
          <div className="auth-showcase-head">
            <div className="lp-auth-logo-lock">
              <span className="lp-brand-mark lp-brand-mark-sm">
                <Image
                  src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
                  alt="LogisOps logo"
                  width={34}
                  height={28}
                  className="lp-brand-mark-img"
                  referrerPolicy="no-referrer"
                />
              </span>
              <span>LogisOps</span>
            </div>
            <h2>Launch Your Operations Floor</h2>
            <p>
              Set up a dedicated multi-tenant workspace for your logistics
              network in seconds.
            </p>
          </div>

          <ul className="auth-features">
            <li>
              <span className="feat-dot" aria-hidden="true">01</span>
              <div>
                <strong>Full Administrator Control</strong>
                Configure customer channels, spend caps, and carrier networks
                from one place.
              </div>
            </li>
            <li>
              <span className="feat-dot" aria-hidden="true">02</span>
              <div>
                <strong>Live Event Stream</strong>
                Track every shipment transition, quote, and policy gate in real
                time.
              </div>
            </li>
            <li>
              <span className="feat-dot" aria-hidden="true">03</span>
              <div>
                <strong>Audited Decisions</strong>
                Every human approval and AI recommendation is recorded in an
                immutable timeline.
              </div>
            </li>
          </ul>
        </aside>

        <div className="auth-card">
          <div className="auth-brand">
            <div className="lp-auth-brand-row">
              <div className="lp-auth-logo-lock">
                <span className="lp-brand-mark lp-brand-mark-sm">
                  <Image
                    src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
                    alt="LogisOps logo"
                    width={34}
                    height={28}
                    className="lp-brand-mark-img"
                    referrerPolicy="no-referrer"
                  />
                </span>
                <span>LogisOps</span>
              </div>
              <Link href="/" className="auth-link">
                ← Back to overview
              </Link>
            </div>
            <h1>Create your workspace</h1>
          </div>
          <p className="auth-lede">
            Create a workspace for your company. You will be its first
            administrator, and can add the rest of your team afterwards.
          </p>
          <SignUpForm />
          <div className="auth-links">
            <span className="text-faint">Already have a workspace?</span>
            <Link href="/login" className="auth-link">
              Sign in →
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
