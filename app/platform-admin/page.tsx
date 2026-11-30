import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { evaluatePlatformAdminAccess } from "@/lib/qa/admin-guard";
import { getPlatformOwnerTelemetry } from "@/lib/qa/platform-telemetry";
import { PlatformOwnerDashboard } from "@/components/qa/platform-owner-dashboard";

export const dynamic = "force-dynamic";

export default async function PlatformAdminPage() {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/platform-admin");
  }

  const adminCheck = evaluatePlatformAdminAccess(user);
  if (!adminCheck.allowed) {
    return (
      <div className="qa-denied-wrap">
        <section className="qa-panel qa-denied-card">
          <div className="qa-denied-icon">
            <ShieldAlert size={22} aria-hidden="true" />
          </div>
          <h1>Platform Owner Access Required</h1>
          <p className="qa-muted">
            The LogisOps Platform Owner Telemetry Console is reserved exclusively for the platform builder and is separate from customer workspace administration.
          </p>
          <p className="qa-mono qa-denied-reason">{adminCheck.reason}</p>
          <div className="qa-form-actions">
            <Link href="/" className="ws-btn ws-btn-primary">
              Return to Control Tower
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const telemetry = await getPlatformOwnerTelemetry({
    email: user.email,
    role: user.role,
  });

  return <PlatformOwnerDashboard initialData={telemetry} />;
}
