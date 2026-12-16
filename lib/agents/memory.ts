import { randomUUID } from "node:crypto";
import { getCurrentScopedOrgId, isUsingLocalStore, query } from "@/lib/db";
import { cacheDel, cacheGetJson, cacheSetJson } from "@/lib/redis";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";
import { getAgentById, type AgentDomainId, type CoreAgentId } from "./catalog";

export type AgentMemoryScope =
  | "EXECUTION_STATE"
  | "DECISION"
  | "TOOL_RESULT"
  | "ARTIFACT"
  | "CONVERSATION"
  | "TASK_HISTORY";

export interface AgentMemoryEntry {
  id: string;
  orgId: string;
  threadId: string | null;
  shipmentId: string | null;
  shipmentRef: string | null;
  orderRef: string | null;
  agentId: CoreAgentId | string;
  scope: AgentMemoryScope;
  domain: AgentDomainId | string;
  importance: number;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface RecordAgentMemoryInput {
  threadId?: string | null;
  shipmentId?: string | null;
  shipmentRef?: string | null;
  orderRef?: string | null;
  agentId: CoreAgentId;
  scope: AgentMemoryScope;
  domain?: AgentDomainId;
  importance?: number;
  summary: string;
  payload?: Record<string, unknown>;
  ttlHours?: number | null;
}

export interface SharedAgentMemoryView {
  scopeMode: "orchestrator_global" | "specialist_domain";
  domain: string;
  focusShipmentMemories: Array<{
    agentId: string;
    scope: AgentMemoryScope;
    summary: string;
    mutations?: string[];
    at: string;
  }>;
  recentDecisionsAndArtifacts: Array<{
    agentId: string;
    scope: AgentMemoryScope;
    domain: string;
    shipmentRef: string | null;
    summary: string;
    at: string;
  }>;
  recentTaskHistory: Array<{
    agentId: string;
    shipmentRef: string | null;
    summary: string;
    at: string;
  }>;
}

// Local-store fallback ring buffer (per-org isolated) used only when Postgres is not active (e.g. unit tests).
const localMemoryByOrg = new Map<string, AgentMemoryEntry[]>();
const MAX_LOCAL_ENTRIES_PER_ORG = 200;

export function resetLocalAgentMemoryForTests(): void {
  localMemoryByOrg.clear();
}

function resolveDomain(agentId: CoreAgentId, explicit?: AgentDomainId): AgentDomainId {
  if (explicit) return explicit;
  return getAgentById(agentId)?.domainId ?? "orchestration";
}

function clampImportance(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 5;
  return Math.max(1, Math.min(10, Math.round(raw)));
}

function sanitizePayload(payload?: Record<string, unknown>): Record<string, unknown> {
  if (!payload || typeof payload !== "object") return {};
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length <= 4_000) return payload;
    return {
      truncated: true,
      preview: serialized.slice(0, 3_600),
    };
  } catch {
    return {};
  }
}

function cacheKeyForMemory(agentId: CoreAgentId, shipmentId?: string | null): string {
  const domain = resolveDomain(agentId);
  const scopePart = agentId === "orchestrator" ? "orch" : domain;
  return `agent_mem:${scopePart}:${shipmentId ?? "global"}`;
}

/**
 * Persist a decision, tool result, execution artifact, conversation summary,
 * or task history entry into tenant-scoped shared memory (`agent_memory_entries`).
 */
export async function recordAgentMemory(
  input: RecordAgentMemoryInput,
): Promise<AgentMemoryEntry | null> {
  const orgId = assertVerifiedOrgId(getCurrentScopedOrgId(), "recordAgentMemory");
  const summary = input.summary.trim().slice(0, 600);
  if (!summary) return null;

  const domain = resolveDomain(input.agentId, input.domain);
  const importance = clampImportance(input.importance);
  const payload = sanitizePayload(input.payload);
  const expiresAtIso =
    typeof input.ttlHours === "number" && input.ttlHours > 0
      ? new Date(Date.now() + input.ttlHours * 3_600_000).toISOString()
      : null;

  const entry: AgentMemoryEntry = {
    id: randomUUID(),
    orgId,
    threadId: input.threadId ?? null,
    shipmentId: input.shipmentId ?? null,
    shipmentRef: input.shipmentRef ?? null,
    orderRef: input.orderRef ?? null,
    agentId: input.agentId,
    scope: input.scope,
    domain,
    importance,
    summary,
    payload,
    createdAt: new Date().toISOString(),
  };

  if (isUsingLocalStore()) {
    const list = localMemoryByOrg.get(orgId) ?? [];
    list.unshift(entry);
    if (list.length > MAX_LOCAL_ENTRIES_PER_ORG) {
      list.length = MAX_LOCAL_ENTRIES_PER_ORG;
    }
    localMemoryByOrg.set(orgId, list);
    return entry;
  }

  try {
    const rows = await query<{ id: string; created_at: Date }>(
      `INSERT INTO agent_memory_entries
         (thread_id, shipment_id, shipment_ref, order_ref, agent_id, scope, domain, importance, summary, payload, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::timestamptz)
       RETURNING id, created_at`,
      [
        entry.threadId,
        entry.shipmentId,
        entry.shipmentRef,
        entry.orderRef,
        entry.agentId,
        entry.scope,
        entry.domain,
        entry.importance,
        entry.summary,
        JSON.stringify(entry.payload),
        expiresAtIso,
      ],
    );
    if (rows[0]?.id) {
      entry.id = rows[0].id;
      entry.createdAt =
        rows[0].created_at instanceof Date
          ? rows[0].created_at.toISOString()
          : String(rows[0].created_at);
    }
  } catch {
    // Non-fatal: keep operations moving even if memory table is unavailable
    return null;
  }

  // Invalidate hot Redis cache for orchestrator and producing domain
  await Promise.all([
    cacheDel(orgId, cacheKeyForMemory("orchestrator", input.shipmentId)).catch(() => {}),
    cacheDel(orgId, cacheKeyForMemory("orchestrator", null)).catch(() => {}),
    cacheDel(orgId, cacheKeyForMemory(input.agentId, input.shipmentId)).catch(() => {}),
    cacheDel(orgId, cacheKeyForMemory(input.agentId, null)).catch(() => {}),
  ]);

  return entry;
}

/**
 * Convenience helper to record a compact LangGraph / Orchestrator execution state
 * artifact so follow-up runs and operator prompts inherit full execution context.
 */
export async function recordSharedExecutionState(input: {
  threadId: string;
  shipmentId?: string | null;
  shipmentRef?: string | null;
  orderRef?: string | null;
  agentId?: CoreAgentId;
  stage: string;
  summary: string;
  mutations?: string[];
  artifacts?: Record<string, unknown>;
}): Promise<AgentMemoryEntry | null> {
  return recordAgentMemory({
    threadId: input.threadId,
    shipmentId: input.shipmentId ?? null,
    shipmentRef: input.shipmentRef ?? null,
    orderRef: input.orderRef ?? null,
    agentId: input.agentId ?? "orchestrator",
    scope: "EXECUTION_STATE",
    domain: "orchestration",
    importance: 9,
    summary: input.summary,
    payload: {
      stage: input.stage,
      mutations: (input.mutations ?? []).slice(0, 20),
      ...(input.artifacts ?? {}),
    },
    ttlHours: 24 * 14,
  });
}

function toCompactMemoryView(
  agentId: CoreAgentId,
  shipmentId: string | null | undefined,
  entries: AgentMemoryEntry[],
): SharedAgentMemoryView {
  const isOrchestrator = agentId === "orchestrator";
  const domain = resolveDomain(agentId);

  const focusEntries = shipmentId
    ? entries.filter((e) => e.shipmentId === shipmentId).slice(0, isOrchestrator ? 12 : 8)
    : [];

  const nonFocus = shipmentId
    ? entries.filter((e) => e.shipmentId !== shipmentId)
    : entries;

  const decisionsAndArtifacts = nonFocus
    .filter((e) =>
      ["EXECUTION_STATE", "DECISION", "TOOL_RESULT", "ARTIFACT"].includes(e.scope),
    )
    .slice(0, isOrchestrator ? 10 : 5);

  const taskHistory = entries
    .filter((e) => e.scope === "TASK_HISTORY" || e.scope === "CONVERSATION")
    .slice(0, isOrchestrator ? 8 : 4);

  return {
    scopeMode: isOrchestrator ? "orchestrator_global" : "specialist_domain",
    domain,
    focusShipmentMemories: focusEntries.map((e) => ({
      agentId: String(e.agentId),
      scope: e.scope,
      summary: e.summary,
      ...(Array.isArray(e.payload?.mutations)
        ? { mutations: (e.payload.mutations as string[]).slice(0, 6) }
        : {}),
      at: e.createdAt,
    })),
    recentDecisionsAndArtifacts: decisionsAndArtifacts.map((e) => ({
      agentId: String(e.agentId),
      scope: e.scope,
      domain: String(e.domain),
      shipmentRef: e.shipmentRef,
      summary: e.summary,
      at: e.createdAt,
    })),
    recentTaskHistory: taskHistory.map((e) => ({
      agentId: String(e.agentId),
      shipmentRef: e.shipmentRef,
      summary: e.summary,
      at: e.createdAt,
    })),
  };
}

/**
 * Retrieve relevance-filtered shared memory for an agent:
 * - Orchestrator sees cross-domain decisions, tool results, execution artifacts, and task history.
 * - Specialists see all handoff/artifact memory for their target shipment plus ONLY their own domain.
 */
export async function getSharedMemoryForAgent(input: {
  agentId: CoreAgentId;
  shipmentId?: string | null;
  threadId?: string | null;
  limit?: number;
}): Promise<SharedAgentMemoryView> {
  const orgId = assertVerifiedOrgId(getCurrentScopedOrgId(), "getSharedMemoryForAgent");
  const isOrchestrator = input.agentId === "orchestrator";
  const domain = resolveDomain(input.agentId);
  const maxRows = Math.max(4, Math.min(30, input.limit ?? (isOrchestrator ? 20 : 12)));

  if (isUsingLocalStore()) {
    const all = localMemoryByOrg.get(orgId) ?? [];
    const filtered = all
      .filter((e) => {
        if (input.shipmentId && e.shipmentId === input.shipmentId) return true;
        if (input.threadId && e.threadId === input.threadId) return true;
        if (isOrchestrator) return true;
        return e.domain === domain || e.domain === "orchestration";
      })
      .slice(0, maxRows);
    return toCompactMemoryView(input.agentId, input.shipmentId, filtered);
  }

  const cacheKey = cacheKeyForMemory(input.agentId, input.shipmentId);
  if (!input.threadId) {
    const cached = await cacheGetJson<SharedAgentMemoryView>(orgId, cacheKey);
    if (cached) return cached;
  }

  type Row = {
    id: string;
    org_id: string;
    thread_id: string | null;
    shipment_id: string | null;
    shipment_ref: string | null;
    order_ref: string | null;
    agent_id: string;
    scope: AgentMemoryScope;
    domain: string;
    importance: number;
    summary: string;
    payload: Record<string, unknown> | null;
    created_at: Date;
  };

  let rows: Row[] = [];
  try {
    if (isOrchestrator) {
      rows = await query<Row>(
        `SELECT id, org_id, thread_id, shipment_id, shipment_ref, order_ref,
                agent_id, scope, domain, importance, summary, payload, created_at
           FROM agent_memory_entries
          WHERE (expires_at IS NULL OR expires_at > now())
          ORDER BY
            CASE WHEN $1::uuid IS NOT NULL AND shipment_id = $1::uuid THEN 0 ELSE 1 END ASC,
            CASE WHEN $2::text IS NOT NULL AND thread_id = $2::text THEN 0 ELSE 1 END ASC,
            importance DESC,
            created_at DESC
          LIMIT $3`,
        [input.shipmentId ?? null, input.threadId ?? null, maxRows],
      );
    } else {
      rows = await query<Row>(
        `SELECT id, org_id, thread_id, shipment_id, shipment_ref, order_ref,
                agent_id, scope, domain, importance, summary, payload, created_at
           FROM agent_memory_entries
          WHERE (expires_at IS NULL OR expires_at > now())
            AND (
              ($1::uuid IS NOT NULL AND shipment_id = $1::uuid)
              OR ($2::text IS NOT NULL AND thread_id = $2::text)
              OR domain IN ($3, 'orchestration')
            )
          ORDER BY
            CASE WHEN $1::uuid IS NOT NULL AND shipment_id = $1::uuid THEN 0 ELSE 1 END ASC,
            importance DESC,
            created_at DESC
          LIMIT $4`,
        [input.shipmentId ?? null, input.threadId ?? null, domain, maxRows],
      );
    }
  } catch {
    rows = [];
  }

  const entries: AgentMemoryEntry[] = rows.map((r) => ({
    id: r.id,
    orgId: r.org_id,
    threadId: r.thread_id,
    shipmentId: r.shipment_id,
    shipmentRef: r.shipment_ref,
    orderRef: r.order_ref,
    agentId: r.agent_id,
    scope: r.scope,
    domain: r.domain,
    importance: Number(r.importance ?? 5),
    summary: r.summary,
    payload: (r.payload ?? {}) as Record<string, unknown>,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));

  const view = toCompactMemoryView(input.agentId, input.shipmentId, entries);
  if (!input.threadId) {
    await cacheSetJson(orgId, cacheKey, view, 45).catch(() => {});
  }
  return view;
}

const PROTECTED_CONTEXT_KEYS = new Set([
  "tenantWorkspaceId",
  "overview",
  "shipmentCountsByState",
  "workQueueByState",
  "focusShipment",
  "sharedMemory",
  "activePolicy",
  "openExceptions",
  "pendingApprovals",
]);

/**
 * Enforces a deterministic context budget so agents receive relevant domain data
 * without ever being overwhelmed by oversized JSON lists.
 */
export function compactContextSnapshot(
  snapshot: Record<string, unknown>,
  options?: { maxChars?: number },
): Record<string, unknown> {
  const maxChars = options?.maxChars ?? 20_000;
  let serialized = "";
  try {
    serialized = JSON.stringify(snapshot);
  } catch {
    return snapshot;
  }
  if (serialized.length <= maxChars) return snapshot;

  const trimmed: Record<string, unknown> = { ...snapshot };
  // Trim largest non-protected arrays progressively until within budget
  for (const cap of [10, 6, 4, 2]) {
    for (const [k, v] of Object.entries(trimmed)) {
      if (PROTECTED_CONTEXT_KEYS.has(k)) continue;
      if (Array.isArray(v) && v.length > cap) {
        trimmed[k] = v.slice(0, cap);
      }
    }
    try {
      if (JSON.stringify(trimmed).length <= maxChars) {
        return trimmed;
      }
    } catch {
      break;
    }
  }
  return trimmed;
}
