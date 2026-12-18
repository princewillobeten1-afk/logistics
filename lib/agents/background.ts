import {
  classifyGeminiError,
  getAgentForBackendWorkflow,
  type BackendWorkflow,
  type CoreAgentId,
} from "./catalog";
import { getServerGeminiKey } from "./gemini-client";
import { executeAgentTask, type ExecuteAgentTaskOutput } from "./orchestrator";
import { toolRunDeterministicGuardrailSweep } from "./graph-tools";
import { query, runWithOrgScope } from "@/lib/db";
import {
  assertVerifiedOrgId,
  checkTenantRateLimit,
} from "@/lib/tenant-guard";

const globalForBg = globalThis as unknown as {
  agentBgCooldowns?: Map<string, { lastRunAt: number; inFlight?: Promise<unknown> }>;
};

const cooldownStore =
  globalForBg.agentBgCooldowns ??
  (globalForBg.agentBgCooldowns = new Map());

export interface BackgroundDispatchInput {
  workflow: BackendWorkflow;
  orgId: string | null;
  reference?: string;
  task?: string;
  actorEmail?: string | null;
  specialistIds?: CoreAgentId[];
  dedupeKey?: string;
  cooldownMs?: number;
  workKind?: string;
}

/**
 * Executes a single backend agent workflow inside the caller's tenant org scope
 * and records completion in `work_items` without exposing any UI surface.
 */
export async function runBackendAgentWorkflow({
  workflow,
  orgId,
  reference,
  task,
  actorEmail,
  specialistIds,
  workKind,
}: BackgroundDispatchInput): Promise<ExecuteAgentTaskOutput | null> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "runBackendAgentWorkflow");
  if (!getServerGeminiKey()) {
    return null;
  }

  const agent = getAgentForBackendWorkflow(workflow);
  const resolvedTask = task?.trim() || agent.quickPrompts[0];

  return runWithOrgScope(verifiedOrgId, async () => {
    const out = await executeAgentTask({
      agentId: agent.id as CoreAgentId,
      task: resolvedTask,
      reference,
      actorEmail: actorEmail ?? "system@background",
      specialistIds,
    });

    if (workKind) {
      const dedupe = `bg:${workflow}:${reference ?? "all"}:${Math.floor(Date.now() / 15000)}`;
      try {
        await query(
          `INSERT INTO work_items (kind, state, payload, priority, dedupe_key)
           VALUES ($1, 'DONE', $2::jsonb, 15, $3)
           ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
          [
            workKind,
            JSON.stringify({
              workflow,
              agent: agent.id,
              reference: out.resolvedReference,
              confidence: out.result.confidence,
              requiresHumanApproval: out.result.requiresHumanApproval,
              failedSpecialists:
                out.result.delegations
                  ?.filter((delegation) => delegation.status === "ERROR")
                  .map((delegation) => delegation.agentId) ?? [],
            }),
            dedupe,
          ],
        );
      } catch {
        // Non-fatal work item logging
      }
    }

    return out;
  });
}

/**
 * Schedules a non-blocking background agent run with per-workflow+reference
 * deduplication and cooldown so repeated UI interactions never stampede Gemini.
 */
export function scheduleBackgroundAgent(
  input: BackgroundDispatchInput,
): void {
  const verifiedOrgId = assertVerifiedOrgId(input.orgId, "scheduleBackgroundAgent");
  if (!getServerGeminiKey()) return;

  const rate = checkTenantRateLimit(verifiedOrgId, "bg-agents", 60, 60_000);
  if (!rate.allowed) return;

  const cooldownMs = input.cooldownMs ?? 90_000;
  const rawDedupe =
    input.dedupeKey ?? `${input.workflow}:${input.reference ?? "all"}`;
  const key = rawDedupe.startsWith(`${verifiedOrgId}:`)
    ? rawDedupe
    : `${verifiedOrgId}:${rawDedupe}`;
  const existing = cooldownStore.get(key);
  const now = Date.now();

  if (existing) {
    if (existing.inFlight) return;
    if (now - existing.lastRunAt < cooldownMs) return;
  }

  const job = runBackendAgentWorkflow({ ...input, orgId: verifiedOrgId })
    .catch((err) => {
      const mapped = classifyGeminiError(err);
      console.error(
        `[Agents] Background workflow "${input.workflow}" failed: ${mapped.message}`,
      );
      return null;
    })
    .finally(() => {
      const entry = cooldownStore.get(key);
      if (entry) {
        entry.inFlight = undefined;
        entry.lastRunAt = Date.now();
      }
    });

  cooldownStore.set(key, { lastRunAt: now, inFlight: job });
}

export type OperationsSweepScope =
  | "full"
  | "exceptions"
  | "fleet"
  | "supply"
  | "finance"
  | "customer";

const SWEEP_WORKFLOWS: Record<OperationsSweepScope, BackendWorkflow[]> = {
  full: [
    "background.orchestrate",
    "exceptions.triage",
    "planning.fleet_dispatch",
    "tracking.monitor",
    "warehouses.inventory_balance",
    "finance.cost_audit",
    "automation.email_document_sync",
  ],
  exceptions: [
    "background.orchestrate",
    "exceptions.triage",
    "approvals.escalation_gate",
  ],
  fleet: ["planning.fleet_dispatch", "planning.optimize_routes"],
  supply: [
    "orders.validate_intake",
    "warehouses.inventory_balance",
    "carriers.evaluate_quotes",
  ],
  finance: ["finance.cost_audit", "analytics.executive_digest"],
  customer: ["communications.proactive_outreach", "support.customer_reply"],
};

/**
 * Runs a coordinated background operational sweep across specialist agents.
 * Invoked by internal backend automation or `/api/agents/sweep`.
 */
export async function runBackgroundOperationsSweep({
  orgId,
  actorEmail,
  scope = "full",
  reference,
}: {
  orgId: string | null;
  actorEmail?: string | null;
  scope?: OperationsSweepScope;
  reference?: string;
}): Promise<{
  scope: OperationsSweepScope;
  executed: Array<{
    workflow: BackendWorkflow;
    agentId: string;
    summary: string;
    requiresHumanApproval: boolean;
    latencyMs: number;
    delegations: Array<{
      agentId: string;
      status?: "OK" | "ERROR" | "SKIPPED";
      error?: string;
    }>;
  }>;
  failed?: Array<{
    workflow: BackendWorkflow;
    error: string;
  }>;
  skippedReason?: string;
}> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "runBackgroundOperationsSweep");

  // Always run deterministic 3-way FAP audit & 4h cutoff guardrail checks (even without LLM calls)
  const guardrailStats = await runWithOrgScope(verifiedOrgId, () =>
    toolRunDeterministicGuardrailSweep({ orgId: verifiedOrgId, scope }),
  ).catch(() => ({ auditedInvoices: 0, flaggedInvoices: 0, criticalCutoffs: 0 }));

  if (!getServerGeminiKey()) {
    return {
      scope,
      executed: [
        {
          workflow: "finance.cost_audit",
          agentId: "control-tower-orchestrator",
          summary: `Deterministic guardrail sweep completed: audited ${guardrailStats.auditedInvoices} AP bill(s) (${guardrailStats.flaggedInvoices} flagged), ${guardrailStats.criticalCutoffs} critical/breached port cutoff(s).`,
          requiresHumanApproval: guardrailStats.flaggedInvoices > 0 || guardrailStats.criticalCutoffs > 0,
          latencyMs: 0,
          delegations: [],
        },
      ],
      skippedReason: "LLM workflows skipped (no API key configured); deterministic guardrails ran.",
    };
  }

  const workflows = SWEEP_WORKFLOWS[scope] ?? SWEEP_WORKFLOWS.full;
  const executed: Array<{
    workflow: BackendWorkflow;
    agentId: string;
    summary: string;
    requiresHumanApproval: boolean;
    latencyMs: number;
    delegations: Array<{
      agentId: string;
      status?: "OK" | "ERROR" | "SKIPPED";
      error?: string;
    }>;
  }> = [];
  const failed: Array<{ workflow: BackendWorkflow; error: string }> = [];

  if (guardrailStats.auditedInvoices > 0 || guardrailStats.criticalCutoffs > 0) {
    executed.push({
      workflow: "finance.cost_audit",
      agentId: "control-tower-orchestrator",
      summary: `Deterministic guardrail sweep: audited ${guardrailStats.auditedInvoices} AP bill(s) (${guardrailStats.flaggedInvoices} flagged), ${guardrailStats.criticalCutoffs} critical/breached port cutoff(s).`,
      requiresHumanApproval: guardrailStats.flaggedInvoices > 0 || guardrailStats.criticalCutoffs > 0,
      latencyMs: 0,
      delegations: [],
    });
  }

  for (let i = 0; i < workflows.length; i += 1) {
    const wf = workflows[i];
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
    try {
      const out = await runBackendAgentWorkflow({
        workflow: wf,
        orgId: verifiedOrgId,
        reference,
        actorEmail,
        workKind: `sweep.${wf}`,
      });
      if (out) {
        executed.push({
          workflow: wf,
          agentId: out.agent.id,
          summary: out.result.summary,
          requiresHumanApproval: out.result.requiresHumanApproval,
          latencyMs: out.meta.latencyMs,
          delegations: out.result.delegations ?? [],
        });
      }
    } catch (err) {
      failed.push({
        workflow: wf,
        error: err instanceof Error ? err.message : String(err ?? "Sweep workflow failed"),
      });
    }
  }

  return {
    scope,
    executed,
    ...(failed.length > 0 ? { failed } : {}),
  };
}
