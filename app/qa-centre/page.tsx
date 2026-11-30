import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { currentUser } from "@/lib/auth";
import { evaluatePlatformAdminAccess } from "@/lib/qa/admin-guard";
import { discoverRealAgentsWithTelemetry } from "@/lib/qa/ai-eval-engine";
import {
  LOAD_TEST_PROFILES,
  REGRESSION_SUITES,
  WORKFLOW_TRIGGERS,
} from "@/lib/qa/assurance-engine";
import { BUSINESS_CATEGORIES, BUSINESS_TEMPLATES } from "@/lib/qa/business-engine";
import { LOGISTICS_OPERATIONS_SCENARIOS } from "@/lib/qa/operations-engine";
import {
  computeProductionReadiness,
  computeQaDashboardSummary,
  loadQaState,
} from "@/lib/qa/store";
import { QaCentreShell } from "@/components/qa/qa-centre-shell";
import type { QaOverviewPayload } from "@/components/qa/qa-client-types";

export const dynamic = "force-dynamic";

export default async function QaCentrePage() {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/qa-centre");
  }

  const adminCheck = evaluatePlatformAdminAccess(user);
  if (!adminCheck.allowed) {
    return (
      <div className="qa-denied-wrap">
        <section className="qa-panel qa-denied-card">
          <div className="qa-denied-icon">
            <ShieldAlert size={22} aria-hidden="true" />
          </div>
          <h1>Platform Administrator Access Required</h1>
          <p className="qa-muted">
            The LogisOps QA &amp; Simulation Centre is restricted to authorized internal platform administrators and is hidden from standard customer workspaces.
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

  const state = await loadQaState();
  const initialData: QaOverviewPayload = {
    admin: {
      email: user.email,
      role: user.role,
      allowlistConfigured: adminCheck.allowlistConfigured,
      accessNote: adminCheck.reason,
    },
    summary: computeQaDashboardSummary(state),
    readiness: computeProductionReadiness(state),
    agents: discoverRealAgentsWithTelemetry(state.executions),
    businesses: state.businesses,
    scenarios: state.scenarios,
    executions: state.executions,
    bugs: state.bugs,
    mocks: state.mocks,
    auditLogs: state.auditLogs,
    catalogs: {
      businessTemplates: BUSINESS_TEMPLATES,
      businessCategories: BUSINESS_CATEGORIES,
      operationScenarios: LOGISTICS_OPERATIONS_SCENARIOS,
      workflowTriggers: WORKFLOW_TRIGGERS,
      loadProfiles: Object.entries(LOAD_TEST_PROFILES).map(([id, profile]) => ({
        id: id as keyof typeof LOAD_TEST_PROFILES,
        ...profile,
      })),
      regressionSuites: REGRESSION_SUITES,
    },
  };

  return <QaCentreShell initialData={initialData} />;
}
