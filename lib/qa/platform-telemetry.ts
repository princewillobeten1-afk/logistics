import {
  readCrossTenantPlatformSnapshot,
  type CrossTenantFailureSnapshot,
  type CrossTenantOrgSnapshot,
  type CrossTenantUserSnapshot,
} from "@/lib/db";
import { getPlatformOwnerAllowlist } from "@/lib/qa/admin-guard";
import {
  computeProductionReadiness,
  computeQaDashboardSummary,
  loadQaState,
} from "@/lib/qa/store";
import type { ReadinessVerdict } from "@/lib/qa/types";

export type PlatformFailureCategory =
  | CrossTenantFailureSnapshot["source"]
  | "QA";

export interface PlatformFailureEvent {
  id: string;
  source: PlatformFailureCategory;
  orgId: string | null;
  orgName: string | null;
  orgSlug: string | null;
  isSandbox: boolean;
  title: string;
  detail: string;
  actorOrEntity: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  occurredAt: string;
}

export interface PlatformOwnerTelemetry {
  owner: {
    email: string;
    role: string;
    allowlistEmails: string[];
    storageMode: "postgres" | "local";
    generatedAt: string;
  };
  signups: {
    totalCustomerOrgs: number;
    activeCustomerOrgs: number;
    totalSandboxOrgs: number;
    totalCustomerUsers: number;
    totalSandboxUsers: number;
    signupsLast24h: number;
    signupsLast7d: number;
    activeSessions: number;
    recentSignups: CrossTenantUserSnapshot[];
  };
  failures: {
    totalFailures: number;
    failedLogins: number;
    failedIntegrationEvents: number;
    deadWorkItems: number;
    failedAgentRuns: number;
    openExceptions: number;
    failedQaRuns: number;
    openQaBugs: number;
    criticalOrHighQaBugs: number;
    supportTickets: number;
    events: PlatformFailureEvent[];
  };
  health: {
    ai: {
      totalRuns: number;
      failedRuns: number;
      successRatePct: number;
      avgLatencyMs: number;
      pendingOrRunningWork: number;
    };
    integrations: {
      activeConnectors: number;
      totalEvents: number;
      failedEvents: number;
      successRatePct: number;
      avgLatencyMs: number;
      activeMocks: number;
    };
    qa: {
      readinessVerdict: ReadinessVerdict;
      readinessScore: number;
      totalScenarios: number;
      totalExecuted: number;
      passedRuns: number;
      failedRuns: number;
      openBugs: number;
      criticalOrHighBugs: number;
    };
  };
  orgs: CrossTenantOrgSnapshot[];
}

export async function getPlatformOwnerTelemetry(ownerUser: {
  email: string;
  role: string;
}): Promise<PlatformOwnerTelemetry> {
  const [snapshot, qaState] = await Promise.all([
    readCrossTenantPlatformSnapshot(),
    loadQaState(),
  ]);

  const qaSummary = computeQaDashboardSummary(qaState);
  const qaReadiness = computeProductionReadiness(qaState);
  const now = Date.now();
  const cutoff24h = now - 24 * 60 * 60 * 1000;
  const cutoff7d = now - 7 * 24 * 60 * 60 * 1000;

  const customerOrgs = snapshot.orgs.filter((o) => !o.isSandbox);
  const sandboxOrgs = snapshot.orgs.filter((o) => o.isSandbox);
  const customerUsers = snapshot.users.filter((u) => !u.isSandbox);
  const sandboxUsers = snapshot.users.filter((u) => u.isSandbox);

  const signupsLast24h = customerUsers.filter((u) => {
    const t = new Date(u.createdAt).getTime();
    return Number.isFinite(t) && t >= cutoff24h;
  }).length;

  const signupsLast7d = customerUsers.filter((u) => {
    const t = new Date(u.createdAt).getTime();
    return Number.isFinite(t) && t >= cutoff7d;
  }).length;

  const qaFailures: PlatformFailureEvent[] = [];
  for (const exec of qaState.executions) {
    if (exec.status === "FAILED" || exec.status === "BLOCKED") {
      qaFailures.push({
        id: `qa-exec-${exec.id}`,
        source: "QA",
        orgId: exec.sandboxOrgId,
        orgName: exec.sandboxName,
        orgSlug: exec.sandboxId,
        isSandbox: true,
        title: `QA Run ${exec.status}: ${exec.title}`,
        detail: exec.summary || `Execution ${exec.id} finished with ${exec.failedSteps} failed step(s).`,
        actorOrEntity: exec.triggeredBy,
        severity: exec.status === "FAILED" ? "HIGH" : "MEDIUM",
        occurredAt: exec.completedAt || exec.startedAt,
      });
    }
  }

  for (const bug of qaState.bugs) {
    if (bug.status !== "RESOLVED") {
      qaFailures.push({
        id: `qa-bug-${bug.id}`,
        source: "QA",
        orgId: bug.sandboxId,
        orgName: bug.environment || "QA Sandbox",
        orgSlug: bug.sandboxId,
        isSandbox: true,
        title: `QA Bug (${bug.status}): ${bug.title}`,
        detail: bug.errorMessage || bug.actualResult,
        actorOrEntity: bug.failedComponent,
        severity: bug.severity,
        occurredAt: bug.updatedAt || bug.createdAt,
      });
    }
  }

  const events: PlatformFailureEvent[] = [
    ...snapshot.failures,
    ...qaFailures,
  ].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  const aiTotal = snapshot.health.totalAgentRuns;
  const aiFailed = snapshot.health.failedAgentRuns;
  const aiSuccessPct =
    aiTotal > 0 ? Math.round(((aiTotal - aiFailed) / aiTotal) * 1000) / 10 : 100;

  const intTotal = snapshot.health.totalIntegrationEvents;
  const intFailed = snapshot.health.failedIntegrationEvents;
  const intSuccessPct =
    intTotal > 0 ? Math.round(((intTotal - intFailed) / intTotal) * 1000) / 10 : 100;

  const openQaBugs = qaState.bugs.filter((b) => b.status !== "RESOLVED").length;
  const criticalOrHighQaBugs =
    qaSummary.criticalIssues + qaSummary.highPriorityIssues;
  const activeMocksCount = qaState.mocks.filter((m) => !m.isProviderDown).length;
  const readinessScore =
    qaReadiness.dimensions.length > 0
      ? Math.round(
          (qaReadiness.dimensions.filter((d) => d.status === "PASS").length /
            qaReadiness.dimensions.length) *
            100,
        )
      : 0;

  const totalFailures =
    snapshot.health.failedLoginCount +
    intFailed +
    snapshot.health.deadWorkItems +
    aiFailed +
    snapshot.health.openExceptions +
    qaSummary.failed;

  return {
    owner: {
      email: ownerUser.email,
      role: ownerUser.role,
      allowlistEmails: getPlatformOwnerAllowlist(),
      storageMode: snapshot.storageMode,
      generatedAt: snapshot.generatedAt,
    },
    signups: {
      totalCustomerOrgs: customerOrgs.length,
      activeCustomerOrgs: customerOrgs.filter((o) => o.active).length,
      totalSandboxOrgs: sandboxOrgs.length,
      totalCustomerUsers: customerUsers.length,
      totalSandboxUsers: sandboxUsers.length,
      signupsLast24h,
      signupsLast7d,
      activeSessions: snapshot.activeSessionCount,
      recentSignups: customerUsers.slice(0, 100),
    },
    failures: {
      totalFailures,
      failedLogins: snapshot.health.failedLoginCount,
      failedIntegrationEvents: intFailed,
      deadWorkItems: snapshot.health.deadWorkItems,
      failedAgentRuns: aiFailed,
      openExceptions: snapshot.health.openExceptions,
      failedQaRuns: qaSummary.failed,
      openQaBugs,
      criticalOrHighQaBugs,
      supportTickets: snapshot.health.supportTicketCount,
      events: events.slice(0, 200),
    },
    health: {
      ai: {
        totalRuns: aiTotal,
        failedRuns: aiFailed,
        successRatePct: aiSuccessPct,
        avgLatencyMs: snapshot.health.avgAgentLatencyMs,
        pendingOrRunningWork: snapshot.health.pendingOrRunningWorkItems,
      },
      integrations: {
        activeConnectors: snapshot.health.activeConnectors,
        totalEvents: intTotal,
        failedEvents: intFailed,
        successRatePct: intSuccessPct,
        avgLatencyMs: snapshot.health.avgIntegrationLatencyMs,
        activeMocks: activeMocksCount,
      },
      qa: {
        readinessVerdict: qaReadiness.verdict,
        readinessScore,
        totalScenarios: qaState.scenarios.length,
        totalExecuted: qaSummary.totalExecuted,
        passedRuns: qaSummary.passed,
        failedRuns: qaSummary.failed,
        openBugs: openQaBugs,
        criticalOrHighBugs: criticalOrHighQaBugs,
      },
    },
    orgs: snapshot.orgs,
  };
}
