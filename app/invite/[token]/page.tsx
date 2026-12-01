import Image from "next/image";
import Link from "next/link";
import { inspectTeamInvitation } from "@/lib/workspace-admin";
import { AcceptInviteForm } from "./accept-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Workspace Invitation · LogisOps" };

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const info = await inspectTeamInvitation(token);

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <aside className="auth-showcase" aria-label="Workspace isolation details">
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
            <h2>Private Company Workspace</h2>
            <p>
              Every organisation operates inside an isolated data and AI agent
              boundary. Your account is bound exclusively to the workspace that
              invited you.
            </p>
          </div>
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
              <Link href="/login" className="auth-link">
                Sign in →
              </Link>
            </div>
            <h1>
              {info ? `Join ${info.orgName}` : "Workspace invitation"}
            </h1>
          </div>

          {!info ? (
            <div className="ws-panel-stack">
              <p className="auth-error" role="alert">
                This invitation link is invalid or does not exist.
              </p>
              <Link href="/login" className="auth-link">
                Return to sign in
              </Link>
            </div>
          ) : !info.valid ? (
            <div className="ws-panel-stack">
              <p className="auth-error" role="alert">
                {info.reason ?? "This invitation is no longer valid."}
              </p>
              <Link href="/login" className="auth-link">
                Return to sign in
              </Link>
            </div>
          ) : (
            <div className="ws-panel-stack">
              <dl className="kv">
                <dt>Workspace</dt>
                <dd>
                  <strong>{info.orgName}</strong>
                </dd>
                <dt>Assigned role</dt>
                <dd className="ref">{info.role}</dd>
                {info.role !== "ADMIN" && (
                  <>
                    <dt>Departments</dt>
                    <dd>
                      {info.departments.length > 0
                        ? info.departments.join(", ")
                        : "All workspace departments"}
                    </dd>
                    <dt>Branches</dt>
                    <dd>
                      {info.branchCodes.length > 0
                        ? info.branchCodes.join(", ")
                        : "All workspace branches"}
                    </dd>
                  </>
                )}
              </dl>

              <AcceptInviteForm token={token} email={info.email} />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
