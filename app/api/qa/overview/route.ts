import { NextRequest, NextResponse } from "next/server";
import { evaluatePlatformAdminAccess, requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { discoverRealAgentsWithTelemetry } from "@/lib/qa/ai-eval-engine";
import { LOAD_TEST_PROFILES, REGRESSION_SUITES, WORKFLOW_TRIGGERS } from "@/lib/qa/assurance-engine";
import { BUSINESS_CATEGORIES, BUSINESS_TEMPLATES } from "@/lib/qa/business-engine";
import { LOGISTICS_OPERATIONS_SCENARIOS } from "@/lib/qa/operations-engine";
import {
  computeProductionReadiness,
  computeQaDashboardSummary,
  loadQaState,
} from "@/lib/qa/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;

  const state = await loadQaState();
  const summary = computeQaDashboardSummary(state);
  const readiness = computeProductionReadiness(state);
  const agents = discoverRealAgentsWithTelemetry(state.executions);
  const adminAccess = evaluatePlatformAdminAccess(auth.user);

  return NextResponse.json({
    ok: true,
    admin: {
      email: auth.user.email,
      role: auth.user.role,
      allowlistConfigured: adminAccess.allowlistConfigured,
      accessNote: adminAccess.reason,
    },
    summary,
    readiness,
    agents,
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
  });
}
