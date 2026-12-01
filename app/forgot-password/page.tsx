import Image from "next/image";
import Link from "next/link";
import { ForgotPasswordForm } from "./form";

export const metadata = { title: "Reset your password · LogisOps" };

export default function ForgotPasswordPage() {
  return (
    <main className="auth-page">
      <div className="auth-shell">
        <aside className="auth-showcase" aria-label="Account recovery">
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
            <h2>Account Recovery</h2>
            <p>
              Enter your account email address to receive a one-time, time-bound
              password reset link.
            </p>
          </div>
          <ul className="auth-features">
            <li>
              <span className="feat-dot" aria-hidden="true">01</span>
              <div>
                <strong>Single-Use Reset Tokens</strong>
                Reset links expire automatically after 1 hour and can only be
                used once.
              </div>
            </li>
            <li>
              <span className="feat-dot" aria-hidden="true">02</span>
              <div>
                <strong>Session Revocation</strong>
                Completing a password reset immediately revokes all existing
                sessions for your account.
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
            <h1>Reset your password</h1>
          </div>
          <p className="auth-lede">
            Enter your email address and we will send you a link to set a new
            password.
          </p>
          <ForgotPasswordForm />
          <div className="auth-links">
            <Link href="/login" className="auth-link">
              ← Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
