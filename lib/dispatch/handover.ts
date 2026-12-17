import { randomUUID } from "node:crypto";
import { recordAgentMemory } from "@/lib/agents/memory";
import { may, type Role } from "@/lib/auth";
import { getStoredTelegramToken, sendTelegramBotMessage } from "@/lib/channels/telegram";
import {
  getCurrentScopedOrgId,
  identityQuery,
  isUsingLocalStore,
  query,
  runWithOrgScope,
} from "@/lib/db";
import { sealWebhookSecret, unsealWebhookSecret } from "@/lib/integrations/security";
import { isMailConfigured, sendMailDetail } from "@/lib/mail";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export type DispatchTaskStatus =
  | "READY_TO_PICK"
  | "PICKING"
  | "PACKED"
  | "DISPATCHED"
  | "SHORT_STOCK"
  | "CANCELLED";

export type TeamNotificationKind =
  | "DISPATCH_READY"
  | "DISPATCH_OVERDUE"
  | "APPROVAL_REQUIRED"
  | "EXCEPTION_RAISED"
  | "ORDER_DISPATCHED"
  | "ORDER_DELIVERED";

export type TeamNotificationSeverity = "INFO" | "WARN" | "HIGH" | "CRITICAL";

export interface DispatchTaskRecord {
  id: string;
  orgId: string;
  shipmentId: string;
  shipmentRef: string;
  orderRef: string | null;
  warehouseCode: string | null;
  status: DispatchTaskStatus;
  shipmentState: string;
  originCity: string | null;
  destinationCity: string | null;
  cargoDescription: string | null;
  quantity: number | null;
  declaredWeightKg: number | null;
  actualWeightKg: number | null;
  packageCount: number | null;
  sealNumber: string | null;
  trackingRef: string | null;
  handoverNotes: string | null;
  assignedToName: string | null;
  carrierName: string | null;
  dispatchDueAt: string | null;
  pickedAt: string | null;
  packedAt: string | null;
  dispatchedAt: string | null;
  updatedAt: string;
  synthetic?: boolean;
}

export interface TeamNotificationRecord {
  id: string;
  orgId: string;
  userId: string | null;
  kind: TeamNotificationKind;
  severity: TeamNotificationSeverity;
  targetRoles: string[];
  targetDepartment: string | null;
  shipmentId: string | null;
  shipmentRef: string | null;
  orderRef: string | null;
  title: string;
  body: string;
  actionUrl: string | null;
  dedupeKey: string | null;
  readBy: string[];
  isRead: boolean;
  createdAt: string;
}

export interface SlackOpsConfigPublic {
  configured: boolean;
  source: "workspace" | "env" | "none";
  channelLabel: string | null;
  webhookMasked: string | null;
}

// Per-tenant in-memory stores used exclusively when `isUsingLocalStore()` is true (unit tests)
const localDispatchByOrg = new Map<string, Map<string, DispatchTaskRecord>>();
const localNotificationsByOrg = new Map<string, TeamNotificationRecord[]>();
const localSlackByOrg = new Map<string, { webhookSealed: string; channelLabel: string | null }>();

export function resetLocalDispatchAndNotificationsForTests(): void {
  localDispatchByOrg.clear();
  localNotificationsByOrg.clear();
  localSlackByOrg.clear();
}

function getLocalDispatchMap(orgId: string): Map<string, DispatchTaskRecord> {
  let map = localDispatchByOrg.get(orgId);
  if (!map) {
    map = new Map<string, DispatchTaskRecord>();
    localDispatchByOrg.set(orgId, map);
  }
  return map;
}

function getLocalNotificationsList(orgId: string): TeamNotificationRecord[] {
  let list = localNotificationsByOrg.get(orgId);
  if (!list) {
    list = [];
    localNotificationsByOrg.set(orgId, list);
  }
  return list;
}

function getAppOrigin(): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  if (process.env.RENDER_EXTERNAL_URL?.trim()) {
    return process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, "");
  }
  return "http://localhost:3000";
}

function toIso(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Validates Slack Incoming Webhook URLs strictly to prevent SSRF or non-Slack destinations.
 */
export function validateSlackWebhookUrl(rawUrl: string): {
  ok: true;
  url: string;
  masked: string;
} | {
  ok: false;
  error: string;
} {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid HTTPS Slack Incoming Webhook URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Slack Webhook URL must use https://." };
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "hooks.slack.com" && host !== "hooks.slack-gov.com") {
    return {
      ok: false,
      error: "Slack Webhook host must be hooks.slack.com (or hooks.slack-gov.com).",
    };
  }
  if (!parsed.pathname.startsWith("/services/") || parsed.pathname.length < 20) {
    return {
      ok: false,
      error: "Slack Webhook URL must follow https://hooks.slack.com/services/...",
    };
  }
  const parts = parsed.pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  const masked = `https://${host}/services/.../${last.slice(-4)}`;
  return { ok: true, url: parsed.toString(), masked };
}

function maskWebhookUrl(url: string): string {
  const validated = validateSlackWebhookUrl(url);
  if (validated.ok) return validated.masked;
  return "https://hooks.slack.com/services/...";
}

async function resolveWorkspaceSlackWebhook(orgId: string): Promise<{
  webhookUrl: string | null;
  source: "workspace" | "env" | "none";
  channelLabel: string | null;
}> {
  if (isUsingLocalStore()) {
    const stored = localSlackByOrg.get(orgId);
    if (stored) {
      return {
        webhookUrl: unsealWebhookSecret(stored.webhookSealed),
        source: "workspace",
        channelLabel: stored.channelLabel,
      };
    }
  } else {
    try {
      const rows = await identityQuery<{
        ops_slack_webhook_url_sealed: string | null;
        ops_slack_channel_label: string | null;
      }>(
        `SELECT ops_slack_webhook_url_sealed, ops_slack_channel_label
           FROM organisations
          WHERE id = $1
          LIMIT 1`,
        [orgId],
      );
      const sealed = rows[0]?.ops_slack_webhook_url_sealed?.trim();
      if (sealed) {
        const unsealed = unsealWebhookSecret(sealed).trim();
        if (unsealed.startsWith("https://")) {
          return {
            webhookUrl: unsealed,
            source: "workspace",
            channelLabel: rows[0]?.ops_slack_channel_label ?? null,
          };
        }
      }
    } catch {
      // Fallback to env check if column is not yet present
    }
  }

  const envUrl = process.env.SLACK_OPS_WEBHOOK_URL?.trim();
  if (envUrl && validateSlackWebhookUrl(envUrl).ok) {
    return { webhookUrl: envUrl, source: "env", channelLabel: "#ops-dispatch" };
  }
  return { webhookUrl: null, source: "none", channelLabel: null };
}

export async function getWorkspaceSlackConfig(orgId: string): Promise<SlackOpsConfigPublic> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "getWorkspaceSlackConfig");
  const resolved = await resolveWorkspaceSlackWebhook(verifiedOrgId);
  return {
    configured: Boolean(resolved.webhookUrl),
    source: resolved.source,
    channelLabel: resolved.channelLabel,
    webhookMasked: resolved.webhookUrl ? maskWebhookUrl(resolved.webhookUrl) : null,
  };
}

export async function saveWorkspaceSlackConfig(input: {
  orgId: string;
  webhookUrl: string | null;
  channelLabel?: string | null;
}): Promise<SlackOpsConfigPublic> {
  const verifiedOrgId = assertVerifiedOrgId(input.orgId, "saveWorkspaceSlackConfig");
  const cleanLabel = input.channelLabel?.trim().slice(0, 60) || null;

  if (!input.webhookUrl || !input.webhookUrl.trim()) {
    if (isUsingLocalStore()) {
      localSlackByOrg.delete(verifiedOrgId);
    } else {
      await identityQuery(
        `UPDATE organisations
            SET ops_slack_webhook_url_sealed = NULL,
                ops_slack_channel_label = NULL
          WHERE id = $1`,
        [verifiedOrgId],
      );
    }
    return getWorkspaceSlackConfig(verifiedOrgId);
  }

  const validated = validateSlackWebhookUrl(input.webhookUrl);
  if (!validated.ok) {
    throw new Error(validated.error);
  }

  const sealed = sealWebhookSecret(validated.url, { allowDerivedKey: true });
  if (isUsingLocalStore()) {
    localSlackByOrg.set(verifiedOrgId, {
      webhookSealed: sealed,
      channelLabel: cleanLabel,
    });
  } else {
    await identityQuery(
      `UPDATE organisations
          SET ops_slack_webhook_url_sealed = $1,
              ops_slack_channel_label = $2
        WHERE id = $3`,
      [sealed, cleanLabel, verifiedOrgId],
    );
  }
  return getWorkspaceSlackConfig(verifiedOrgId);
}

export async function sendSlackOpsAlert(input: {
  orgId: string;
  title: string;
  body: string;
  severity: TeamNotificationSeverity;
  shipmentRef?: string | null;
  orderRef?: string | null;
  actionUrl?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const resolved = await resolveWorkspaceSlackWebhook(input.orgId);
  if (!resolved.webhookUrl) {
    return { ok: false, error: "Slack webhook is not configured for this workspace." };
  }

  const severityBadge =
    input.severity === "CRITICAL" || input.severity === "HIGH"
      ? "[URGENT]"
      : input.severity === "WARN"
        ? "[ACTION]"
        : "[DISPATCH]";
  const link = `${getAppOrigin()}${input.actionUrl || "/warehouses"}`;

  const fields: Array<{ type: string; text: string }> = [];
  if (input.shipmentRef) {
    fields.push({ type: "mrkdwn", text: `*Shipment:*\n\`${input.shipmentRef}\`` });
  }
  if (input.orderRef) {
    fields.push({ type: "mrkdwn", text: `*Order:*\n\`${input.orderRef}\`` });
  }
  if (resolved.channelLabel) {
    fields.push({ type: "mrkdwn", text: `*Ops Channel:*\n${resolved.channelLabel}` });
  }

  const blocks: Array<Record<string, unknown>> = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: `${severityBadge} ${input.title}`.slice(0, 150),
        emoji: false,
      },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: input.body,
      },
      ...(fields.length > 0 ? { fields } : {}),
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Open in Control Tower" },
          url: link,
          style: "primary",
        },
      ],
    },
  ];

  try {
    const res = await fetch(resolved.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `${severityBadge} ${input.title} — ${input.body} (${link})`,
        blocks,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: `Slack returned HTTP ${res.status}: ${txt.slice(0, 120)}` };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach Slack webhook.",
    };
  }
}

export async function testWorkspaceSlackAlert(
  orgId: string,
): Promise<{ ok: boolean; error?: string }> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "testWorkspaceSlackAlert");
  return sendSlackOpsAlert({
    orgId: verifiedOrgId,
    title: "LogisOps Slack Ops Connected",
    body: "Test alert succeeded. Warehouse pick/pack/dispatch notifications, policy approval requests, and high-severity exceptions will post to this channel.",
    severity: "INFO",
    actionUrl: "/warehouses",
  });
}

async function appendDispatchShipmentEvent(input: {
  shipmentId: string;
  type: string;
  fromState: string | null;
  toState: string | null;
  payload: Record<string, unknown>;
  actor: string;
}): Promise<void> {
  if (isUsingLocalStore()) return;
  const seqRows = await query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM shipment_events WHERE shipment_id = $1`,
    [input.shipmentId],
  ).catch(() => [{ next_seq: 1 }]);
  const seq = Number(seqRows[0]?.next_seq ?? 1) || 1;
  await query(
    `INSERT INTO shipment_events (shipment_id, seq, type, from_state, to_state, payload, actor)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [
      input.shipmentId,
      seq,
      input.type,
      input.fromState,
      input.toState,
      JSON.stringify(input.payload),
      input.actor,
    ],
  ).catch(() => {});
}

async function dispatchTeamEmailAlerts(input: {
  orgId: string;
  targetRoles: string[];
  title: string;
  body: string;
  actionUrl: string | null;
  shipmentRef?: string | null;
}): Promise<void> {
  if (isUsingLocalStore() || !isMailConfigured()) return;
  try {
    const users = await identityQuery<{ email: string; name: string | null; role: string }>(
      `SELECT email, name, role
         FROM users
        WHERE org_id = $1
          AND active = true
          AND (role = 'ADMIN' OR role = ANY($2::text[]))
        ORDER BY created_at ASC
        LIMIT 10`,
      [input.orgId, input.targetRoles],
    );
    if (users.length === 0) return;

    const fullUrl = `${getAppOrigin()}${input.actionUrl || "/warehouses"}`;
    const subject = input.shipmentRef
      ? `[LogisOps] ${input.title} (${input.shipmentRef})`
      : `[LogisOps] ${input.title}`;
    const text = `${input.title}\n\n${input.body}\n\nOpen in Control Tower: ${fullUrl}`;

    await Promise.all(
      users.map((u) =>
        sendMailDetail({
          to: u.email,
          subject,
          text,
        }).catch(() => {}),
      ),
    );
  } catch {
    // Non-fatal email fanout
  }
}

export async function emitTeamNotification(input: {
  orgId?: string;
  userId?: string | null;
  kind: TeamNotificationKind;
  severity?: TeamNotificationSeverity;
  targetRoles?: string[];
  targetDepartment?: string | null;
  shipmentId?: string | null;
  shipmentRef?: string | null;
  orderRef?: string | null;
  title: string;
  body: string;
  actionUrl?: string | null;
  dedupeKey?: string | null;
  metadata?: Record<string, unknown>;
  /** Skip external Slack/Email webhooks when needed in tests. */
  skipExternalFanout?: boolean;
}): Promise<{ inserted: boolean; notification: TeamNotificationRecord | null }> {
  const orgId = assertVerifiedOrgId(
    input.orgId ?? getCurrentScopedOrgId(),
    "emitTeamNotification",
  );
  const severity: TeamNotificationSeverity = input.severity ?? "INFO";
  const targetRoles =
    input.targetRoles && input.targetRoles.length > 0
      ? input.targetRoles
      : ["ADMIN", "DISPATCHER"];
  const actionUrl = input.actionUrl ?? "/warehouses";

  if (isUsingLocalStore()) {
    const list = getLocalNotificationsList(orgId);
    if (input.dedupeKey && list.some((n) => n.dedupeKey === input.dedupeKey)) {
      return { inserted: false, notification: null };
    }
    const record: TeamNotificationRecord = {
      id: randomUUID(),
      orgId,
      userId: input.userId ?? null,
      kind: input.kind,
      severity,
      targetRoles,
      targetDepartment: input.targetDepartment ?? null,
      shipmentId: input.shipmentId ?? null,
      shipmentRef: input.shipmentRef ?? null,
      orderRef: input.orderRef ?? null,
      title: input.title,
      body: input.body,
      actionUrl,
      dedupeKey: input.dedupeKey ?? null,
      readBy: [],
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    list.unshift(record);
    return { inserted: true, notification: record };
  }

  let insertedRow: {
    id: string;
    created_at: Date;
  } | null = null;

  await runWithOrgScope(orgId, async () => {
    const rows = await query<{ id: string; created_at: Date }>(
      `INSERT INTO team_notifications
         (user_id, kind, severity, target_roles, target_department,
          shipment_id, shipment_ref, order_ref, title, body, action_url, dedupe_key, metadata)
       VALUES ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
       ON CONFLICT (org_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id, created_at`,
      [
        input.userId ?? null,
        input.kind,
        severity,
        targetRoles,
        input.targetDepartment ?? null,
        input.shipmentId ?? null,
        input.shipmentRef ?? null,
        input.orderRef ?? null,
        input.title.slice(0, 180),
        input.body.slice(0, 600),
        actionUrl,
        input.dedupeKey ?? null,
        JSON.stringify(input.metadata ?? {}),
      ],
    ).catch(() => []);
    insertedRow = rows[0] ?? null;
  });

  if (!insertedRow) {
    return { inserted: false, notification: null };
  }

  const rowData = insertedRow as { id: string; created_at: Date };
  const record: TeamNotificationRecord = {
    id: rowData.id,
    orgId,
    userId: input.userId ?? null,
    kind: input.kind,
    severity,
    targetRoles,
    targetDepartment: input.targetDepartment ?? null,
    shipmentId: input.shipmentId ?? null,
    shipmentRef: input.shipmentRef ?? null,
    orderRef: input.orderRef ?? null,
    title: input.title,
    body: input.body,
    actionUrl,
    dedupeKey: input.dedupeKey ?? null,
    readBy: [],
    isRead: false,
    createdAt: toIso(rowData.created_at) ?? new Date().toISOString(),
  };

  if (!input.skipExternalFanout) {
    // Non-blocking external fanout so request latency stays unaffected
    void dispatchTeamEmailAlerts({
      orgId,
      targetRoles,
      title: input.title,
      body: input.body,
      actionUrl,
      shipmentRef: input.shipmentRef,
    });
    void sendSlackOpsAlert({
      orgId,
      title: input.title,
      body: input.body,
      severity,
      shipmentRef: input.shipmentRef,
      orderRef: input.orderRef,
      actionUrl,
    });
  }

  return { inserted: true, notification: record };
}

export async function createOrRefreshDispatchTask(input: {
  orgId?: string;
  shipmentId: string;
  shipmentRef: string;
  orderRef?: string | null;
  warehouseCode?: string | null;
  originCity?: string | null;
  destinationCity?: string | null;
  cargoDescription?: string | null;
  quantity?: number | null;
  declaredWeightKg?: number | null;
  carrierName?: string | null;
  dispatchDueAt?: string | null;
  skipExternalFanout?: boolean;
}): Promise<DispatchTaskRecord | null> {
  const orgId = assertVerifiedOrgId(
    input.orgId ?? getCurrentScopedOrgId(),
    "createOrRefreshDispatchTask",
  );
  const dueIso =
    input.dispatchDueAt ?? new Date(Date.now() + 4 * 3_600_000).toISOString();

  let task: DispatchTaskRecord | null = null;

  if (isUsingLocalStore()) {
    const map = getLocalDispatchMap(orgId);
    const existing = map.get(input.shipmentId);
    task = existing
      ? {
          ...existing,
          warehouseCode: input.warehouseCode ?? existing.warehouseCode,
          carrierName: input.carrierName ?? existing.carrierName,
          dispatchDueAt: dueIso,
          updatedAt: new Date().toISOString(),
        }
      : {
          id: randomUUID(),
          orgId,
          shipmentId: input.shipmentId,
          shipmentRef: input.shipmentRef,
          orderRef: input.orderRef ?? null,
          warehouseCode: input.warehouseCode ?? null,
          status: "READY_TO_PICK",
          shipmentState: "BOOKED",
          originCity: input.originCity ?? null,
          destinationCity: input.destinationCity ?? null,
          cargoDescription: input.cargoDescription ?? null,
          quantity: input.quantity ?? null,
          declaredWeightKg: input.declaredWeightKg ?? null,
          actualWeightKg: null,
          packageCount: null,
          sealNumber: null,
          trackingRef: null,
          handoverNotes: null,
          assignedToName: null,
          carrierName: input.carrierName ?? null,
          dispatchDueAt: dueIso,
          pickedAt: null,
          packedAt: null,
          dispatchedAt: null,
          updatedAt: new Date().toISOString(),
        };
    map.set(input.shipmentId, task);
  } else {
    await runWithOrgScope(orgId, async () => {
      const rows = await query<{
        id: string;
        status: DispatchTaskStatus;
        dispatch_due_at: Date | null;
        picked_at: Date | null;
        packed_at: Date | null;
        dispatched_at: Date | null;
        updated_at: Date;
      }>(
        `INSERT INTO dispatch_tasks
           (shipment_id, shipment_ref, order_ref, warehouse_code, declared_weight_kg, dispatch_due_at, metadata)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb)
         ON CONFLICT (org_id, shipment_id) DO UPDATE
           SET order_ref = COALESCE(EXCLUDED.order_ref, dispatch_tasks.order_ref),
               warehouse_code = COALESCE(EXCLUDED.warehouse_code, dispatch_tasks.warehouse_code),
               declared_weight_kg = COALESCE(EXCLUDED.declared_weight_kg, dispatch_tasks.declared_weight_kg),
               dispatch_due_at = COALESCE(dispatch_tasks.dispatch_due_at, EXCLUDED.dispatch_due_at),
               updated_at = now()
         RETURNING id, status, dispatch_due_at, picked_at, packed_at, dispatched_at, updated_at`,
        [
          input.shipmentId,
          input.shipmentRef,
          input.orderRef ?? null,
          input.warehouseCode ?? null,
          input.declaredWeightKg ?? null,
          dueIso,
          JSON.stringify({
            carrierName: input.carrierName ?? null,
            originCity: input.originCity ?? null,
            destinationCity: input.destinationCity ?? null,
          }),
        ],
      );
      const r = rows[0];
      if (r) {
        task = {
          id: r.id,
          orgId,
          shipmentId: input.shipmentId,
          shipmentRef: input.shipmentRef,
          orderRef: input.orderRef ?? null,
          warehouseCode: input.warehouseCode ?? null,
          status: r.status,
          shipmentState: "BOOKED",
          originCity: input.originCity ?? null,
          destinationCity: input.destinationCity ?? null,
          cargoDescription: input.cargoDescription ?? null,
          quantity: input.quantity ?? null,
          declaredWeightKg: input.declaredWeightKg ?? null,
          actualWeightKg: null,
          packageCount: null,
          sealNumber: null,
          trackingRef: null,
          handoverNotes: null,
          assignedToName: null,
          carrierName: input.carrierName ?? null,
          dispatchDueAt: toIso(r.dispatch_due_at),
          pickedAt: toIso(r.picked_at),
          packedAt: toIso(r.packed_at),
          dispatchedAt: toIso(r.dispatched_at),
          updatedAt: toIso(r.updated_at) ?? new Date().toISOString(),
        };
      }
    });
  }

  const lane =
    input.originCity && input.destinationCity
      ? `${input.originCity} -> ${input.destinationCity}`
      : "assigned lane";
  const weightText = input.declaredWeightKg ? ` (${input.declaredWeightKg} kg)` : "";
  const carrierText = input.carrierName ? ` · Carrier: ${input.carrierName}` : "";

  await emitTeamNotification({
    orgId,
    kind: "DISPATCH_READY",
    severity: "INFO",
    targetRoles: ["ADMIN", "DISPATCHER"],
    targetDepartment: "WAREHOUSE",
    shipmentId: input.shipmentId,
    shipmentRef: input.shipmentRef,
    orderRef: input.orderRef ?? null,
    title: `Ready for Warehouse Pick & Dispatch: ${input.shipmentRef}`,
    body: `${input.cargoDescription ?? "Shipment"}${weightText} on ${lane} is booked and staged${
      input.warehouseCode ? ` at ${input.warehouseCode}` : ""
    }${carrierText}. Pick, pack, and confirm handover once dispatched.`,
    actionUrl: `/warehouses?focus=${encodeURIComponent(input.shipmentRef)}`,
    dedupeKey: `dispatch_ready:${input.shipmentId}`,
    skipExternalFanout: input.skipExternalFanout,
  });

  return task;
}

export async function listDispatchTasksForWorkspace(
  orgId: string,
): Promise<DispatchTaskRecord[]> {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "listDispatchTasksForWorkspace");

  if (isUsingLocalStore()) {
    return Array.from(getLocalDispatchMap(verifiedOrgId).values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
  }

  return runWithOrgScope(verifiedOrgId, async () => {
    const taskRows = await query<{
      id: string;
      shipment_id: string;
      shipment_ref: string;
      order_ref: string | null;
      warehouse_code: string | null;
      status: DispatchTaskStatus;
      assigned_to_name: string | null;
      package_count: number | null;
      declared_weight_kg: string | number | null;
      actual_weight_kg: string | number | null;
      seal_number: string | null;
      tracking_ref: string | null;
      handover_notes: string | null;
      dispatch_due_at: Date | null;
      picked_at: Date | null;
      packed_at: Date | null;
      dispatched_at: Date | null;
      updated_at: Date;
      shipment_state: string;
      origin: Record<string, unknown> | null;
      destination: Record<string, unknown> | null;
      cargo: Record<string, unknown> | null;
      booking: Record<string, unknown> | null;
      allocation: Record<string, unknown> | null;
    }>(
      `SELECT dt.id, dt.shipment_id, dt.shipment_ref, dt.order_ref, dt.warehouse_code,
              dt.status, dt.assigned_to_name, dt.package_count, dt.declared_weight_kg,
              dt.actual_weight_kg, dt.seal_number, dt.tracking_ref, dt.handover_notes,
              dt.dispatch_due_at, dt.picked_at, dt.packed_at, dt.dispatched_at, dt.updated_at,
              s.state AS shipment_state, s.origin, s.destination, s.cargo, s.booking, s.allocation
         FROM dispatch_tasks dt
         JOIN shipments s ON s.id = dt.shipment_id
        ORDER BY
          CASE dt.status
            WHEN 'READY_TO_PICK' THEN 0
            WHEN 'PICKING' THEN 1
            WHEN 'PACKED' THEN 2
            WHEN 'SHORT_STOCK' THEN 3
            WHEN 'DISPATCHED' THEN 4
            ELSE 5
          END ASC,
          dt.dispatch_due_at ASC NULLS LAST,
          dt.updated_at DESC
        LIMIT 80`,
    );

    const seenShipmentIds = new Set<string>();
    const results: DispatchTaskRecord[] = taskRows.map((r) => {
      seenShipmentIds.add(r.shipment_id);
      const originCity =
        typeof r.origin?.city === "string"
          ? r.origin.city
          : typeof r.origin?.address === "string"
            ? r.origin.address
            : null;
      const destCity =
        typeof r.destination?.city === "string"
          ? r.destination.city
          : typeof r.destination?.address === "string"
            ? r.destination.address
            : null;
      const declWeight =
        r.declared_weight_kg !== null && r.declared_weight_kg !== undefined
          ? Number(r.declared_weight_kg)
          : r.cargo?.weight_kg !== undefined
            ? Number(r.cargo.weight_kg)
            : null;
      const lines = Array.isArray(r.allocation?.lines)
        ? (r.allocation?.lines as Array<{ warehouse?: string }>)
        : [];
      const wh =
        r.warehouse_code ??
        (typeof lines[0]?.warehouse === "string" ? lines[0].warehouse : null);

      return {
        id: r.id,
        orgId: verifiedOrgId,
        shipmentId: r.shipment_id,
        shipmentRef: r.shipment_ref,
        orderRef: r.order_ref,
        warehouseCode: wh,
        status: r.status,
        shipmentState: r.shipment_state,
        originCity,
        destinationCity: destCity,
        cargoDescription:
          typeof r.cargo?.description === "string" ? r.cargo.description : null,
        quantity:
          r.cargo?.quantity !== undefined && Number.isFinite(Number(r.cargo.quantity))
            ? Number(r.cargo.quantity)
            : null,
        declaredWeightKg:
          declWeight !== null && Number.isFinite(declWeight) ? declWeight : null,
        actualWeightKg:
          r.actual_weight_kg !== null && r.actual_weight_kg !== undefined
            ? Number(r.actual_weight_kg)
            : null,
        packageCount: r.package_count,
        sealNumber: r.seal_number,
        trackingRef: r.tracking_ref,
        handoverNotes: r.handover_notes,
        assignedToName: r.assigned_to_name,
        carrierName:
          typeof r.booking?.carrier_name === "string"
            ? r.booking.carrier_name
            : typeof r.booking?.carrier_code === "string"
              ? r.booking.carrier_code
              : null,
        dispatchDueAt: toIso(r.dispatch_due_at),
        pickedAt: toIso(r.picked_at),
        packedAt: toIso(r.packed_at),
        dispatchedAt: toIso(r.dispatched_at),
        updatedAt: toIso(r.updated_at) ?? new Date().toISOString(),
      };
    });

    // Include legacy/pre-migration BOOKED shipments as ready-to-pick items so operators can dispatch them directly
    const legacyBooked = await query<{
      id: string;
      reference: string;
      customer_ref: string | null;
      state: string;
      origin: Record<string, unknown> | null;
      destination: Record<string, unknown> | null;
      cargo: Record<string, unknown> | null;
      booking: Record<string, unknown> | null;
      allocation: Record<string, unknown> | null;
      deadline: Date | null;
      updated_at: Date;
    }>(
      `SELECT id, reference, customer_ref, state, origin, destination, cargo, booking, allocation, deadline, updated_at
         FROM shipments
        WHERE state = 'BOOKED'
        ORDER BY updated_at DESC
        LIMIT 30`,
    );

    for (const s of legacyBooked) {
      if (seenShipmentIds.has(s.id)) continue;
      const lines = Array.isArray(s.allocation?.lines)
        ? (s.allocation?.lines as Array<{ warehouse?: string }>)
        : [];
      results.push({
        id: `legacy:${s.id}`,
        orgId: verifiedOrgId,
        shipmentId: s.id,
        shipmentRef: s.reference,
        orderRef: s.customer_ref,
        warehouseCode: typeof lines[0]?.warehouse === "string" ? lines[0].warehouse : null,
        status: "READY_TO_PICK",
        shipmentState: s.state,
        originCity: typeof s.origin?.city === "string" ? s.origin.city : null,
        destinationCity: typeof s.destination?.city === "string" ? s.destination.city : null,
        cargoDescription:
          typeof s.cargo?.description === "string" ? s.cargo.description : null,
        quantity:
          s.cargo?.quantity !== undefined && Number.isFinite(Number(s.cargo.quantity))
            ? Number(s.cargo.quantity)
            : null,
        declaredWeightKg:
          s.cargo?.weight_kg !== undefined && Number.isFinite(Number(s.cargo.weight_kg))
            ? Number(s.cargo.weight_kg)
            : null,
        actualWeightKg: null,
        packageCount: null,
        sealNumber: null,
        trackingRef: null,
        handoverNotes: null,
        assignedToName: null,
        carrierName:
          typeof s.booking?.carrier_name === "string"
            ? s.booking.carrier_name
            : typeof s.booking?.carrier_code === "string"
              ? s.booking.carrier_code
              : null,
        dispatchDueAt: toIso(s.deadline),
        pickedAt: null,
        packedAt: null,
        dispatchedAt: null,
        updatedAt: toIso(s.updated_at) ?? new Date().toISOString(),
        synthetic: true,
      });
    }

    return results;
  });
}

export async function getDispatchTaskForShipment(
  orgId: string,
  shipmentId: string,
): Promise<DispatchTaskRecord | null> {
  const all = await listDispatchTasksForWorkspace(orgId);
  return all.find((t) => t.shipmentId === shipmentId) ?? null;
}

export async function advanceDispatchTask(input: {
  orgId?: string;
  shipmentId?: string;
  shipmentRef: string;
  nextStatus: "PICKING" | "PACKED" | "DISPATCHED" | "SHORT_STOCK";
  actor: { id: string; email: string; name: string | null; role: Role };
  packageCount?: number | null;
  actualWeightKg?: number | null;
  sealNumber?: string | null;
  trackingRef?: string | null;
  handoverNotes?: string | null;
  shortStockReason?: string | null;
  skipExternalFanout?: boolean;
}): Promise<{
  task: DispatchTaskRecord;
  shipmentState: string;
  weightVarianceFlagged: boolean;
}> {
  const orgId = assertVerifiedOrgId(
    input.orgId ?? getCurrentScopedOrgId(),
    "advanceDispatchTask",
  );
  if (!may(input.actor.role, "EDIT_SHIPMENT") && !may(input.actor.role, "ADMINISTER")) {
    throw new Error("Permission denied: Dispatcher, Approver, or Admin role required.");
  }

  const cleanRef = input.shipmentRef.trim();
  if (!cleanRef && !input.shipmentId) {
    throw new Error("Shipment reference or ID is required.");
  }

  const operatorName = input.actor.name?.trim() || input.actor.email;
  const nowIso = new Date().toISOString();
  let weightVarianceFlagged = false;

  if (isUsingLocalStore()) {
    const map = getLocalDispatchMap(orgId);
    const existing = Array.from(map.values()).find(
      (t) =>
        (input.shipmentId && t.shipmentId === input.shipmentId) ||
        t.shipmentRef.toUpperCase() === cleanRef.toUpperCase(),
    );
    const shipmentId = existing?.shipmentId ?? input.shipmentId ?? randomUUID();
    const declaredKg = existing?.declaredWeightKg ?? null;
    const actualKg = input.actualWeightKg ?? existing?.actualWeightKg ?? null;

    if (
      input.nextStatus === "PACKED" &&
      declaredKg &&
      actualKg &&
      declaredKg > 0 &&
      Math.abs(actualKg - declaredKg) / declaredKg > 0.2 &&
      Math.abs(actualKg - declaredKg) >= 5
    ) {
      weightVarianceFlagged = true;
      await emitTeamNotification({
        orgId,
        kind: "EXCEPTION_RAISED",
        severity: "WARN",
        targetRoles: ["ADMIN", "DISPATCHER"],
        shipmentId,
        shipmentRef: cleanRef || existing?.shipmentRef || shipmentId,
        orderRef: existing?.orderRef ?? null,
        title: `Weight Variance Detected at Packing: ${cleanRef}`,
        body: `Actual packed weight (${actualKg} kg) differs from declared weight (${declaredKg} kg) by >20%. Dispatch can proceed, flagged for review.`,
        actionUrl: `/shipments/${encodeURIComponent(cleanRef)}`,
        dedupeKey: `weight_variance:${shipmentId}`,
        skipExternalFanout: input.skipExternalFanout,
      });
    }

    const updated: DispatchTaskRecord = {
      id: existing?.id ?? randomUUID(),
      orgId,
      shipmentId,
      shipmentRef: existing?.shipmentRef ?? cleanRef,
      orderRef: existing?.orderRef ?? null,
      warehouseCode: existing?.warehouseCode ?? null,
      status: input.nextStatus,
      shipmentState:
        input.nextStatus === "DISPATCHED"
          ? "IN_TRANSIT"
          : input.nextStatus === "SHORT_STOCK"
            ? "EXCEPTION"
            : existing?.shipmentState ?? "BOOKED",
      originCity: existing?.originCity ?? null,
      destinationCity: existing?.destinationCity ?? null,
      cargoDescription: existing?.cargoDescription ?? null,
      quantity: existing?.quantity ?? null,
      declaredWeightKg: declaredKg,
      actualWeightKg: actualKg,
      packageCount: input.packageCount ?? existing?.packageCount ?? null,
      sealNumber: input.sealNumber ?? existing?.sealNumber ?? null,
      trackingRef: input.trackingRef ?? existing?.trackingRef ?? null,
      handoverNotes: input.handoverNotes ?? existing?.handoverNotes ?? null,
      assignedToName: operatorName,
      carrierName: existing?.carrierName ?? null,
      dispatchDueAt: existing?.dispatchDueAt ?? null,
      pickedAt:
        input.nextStatus === "PICKING" || input.nextStatus === "PACKED" || input.nextStatus === "DISPATCHED"
          ? existing?.pickedAt ?? nowIso
          : existing?.pickedAt ?? null,
      packedAt:
        input.nextStatus === "PACKED" || input.nextStatus === "DISPATCHED"
          ? existing?.packedAt ?? nowIso
          : existing?.packedAt ?? null,
      dispatchedAt: input.nextStatus === "DISPATCHED" ? nowIso : existing?.dispatchedAt ?? null,
      updatedAt: nowIso,
    };
    map.set(shipmentId, updated);

    await runWithOrgScope(orgId, async () => {
      await recordAgentMemory({
        shipmentId,
        shipmentRef: updated.shipmentRef,
        orderRef: updated.orderRef,
        agentId: "warehouse-coordination",
        scope: input.nextStatus === "DISPATCHED" ? "TOOL_RESULT" : "TASK_HISTORY",
        importance: input.nextStatus === "DISPATCHED" || input.nextStatus === "SHORT_STOCK" ? 8 : 6,
        summary: `Warehouse floor marked ${updated.shipmentRef} as ${input.nextStatus} by ${operatorName}${
          actualKg ? ` (${actualKg} kg)` : ""
        }.`,
        payload: {
          status: input.nextStatus,
          packageCount: updated.packageCount,
          actualWeightKg: updated.actualWeightKg,
          trackingRef: updated.trackingRef,
        },
      });
    });

    if (input.nextStatus === "DISPATCHED") {
      await emitTeamNotification({
        orgId,
        kind: "ORDER_DISPATCHED",
        severity: "INFO",
        targetRoles: ["ADMIN", "DISPATCHER"],
        shipmentId,
        shipmentRef: updated.shipmentRef,
        orderRef: updated.orderRef,
        title: `Shipment Dispatched & In Transit: ${updated.shipmentRef}`,
        body: `Confirmed handed over by ${operatorName}. Customer notification and live tracking monitors are active.`,
        actionUrl: `/shipments/${encodeURIComponent(updated.shipmentRef)}`,
        dedupeKey: `order_dispatched:${shipmentId}`,
        skipExternalFanout: input.skipExternalFanout,
      });
    } else if (input.nextStatus === "SHORT_STOCK") {
      await emitTeamNotification({
        orgId,
        kind: "EXCEPTION_RAISED",
        severity: "HIGH",
        targetRoles: ["ADMIN", "DISPATCHER"],
        shipmentId,
        shipmentRef: updated.shipmentRef,
        orderRef: updated.orderRef,
        title: `Warehouse Short Stock Exception: ${updated.shipmentRef}`,
        body: input.shortStockReason?.trim() || `Warehouse team reported insufficient physical stock while picking ${updated.shipmentRef}.`,
        actionUrl: `/exceptions`,
        dedupeKey: `short_stock:${shipmentId}`,
        skipExternalFanout: input.skipExternalFanout,
      });
    }

    return {
      task: updated,
      shipmentState: updated.shipmentState,
      weightVarianceFlagged,
    };
  }

  return runWithOrgScope(orgId, async () => {
    const shipRows = await query<{
      id: string;
      reference: string;
      order_id: string | null;
      customer_ref: string | null;
      state: string;
      origin: Record<string, unknown> | null;
      destination: Record<string, unknown> | null;
      cargo: Record<string, unknown> | null;
      booking: Record<string, unknown> | null;
      allocation: Record<string, unknown> | null;
      origin_contact_id: string | null;
    }>(
      input.shipmentId
        ? `SELECT id, reference, order_id, customer_ref, state, origin, destination, cargo, booking, allocation, origin_contact_id
             FROM shipments WHERE id = $1 LIMIT 1`
        : `SELECT id, reference, order_id, customer_ref, state, origin, destination, cargo, booking, allocation, origin_contact_id
             FROM shipments WHERE upper(reference) = upper($1) LIMIT 1`,
      [input.shipmentId ?? cleanRef],
    );
    const ship = shipRows[0];
    if (!ship) {
      throw new Error(`Shipment ${cleanRef || input.shipmentId} not found in this workspace.`);
    }

    const declaredWeightKg =
      ship.cargo?.weight_kg !== undefined && Number.isFinite(Number(ship.cargo.weight_kg))
        ? Number(ship.cargo.weight_kg)
        : null;
    const allocLines = Array.isArray(ship.allocation?.lines)
      ? (ship.allocation?.lines as Array<{ warehouse?: string }>)
      : [];
    const whCode =
      typeof allocLines[0]?.warehouse === "string" ? allocLines[0].warehouse : null;

    // Ensure dispatch_tasks row exists before advancing
    await query(
      `INSERT INTO dispatch_tasks (shipment_id, shipment_ref, order_ref, warehouse_code, declared_weight_kg)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (org_id, shipment_id) DO NOTHING`,
      [ship.id, ship.reference, ship.customer_ref, whCode, declaredWeightKg],
    );

    let nextShipmentState = ship.state;

    if (input.nextStatus === "PICKING") {
      await query(
        `UPDATE dispatch_tasks
            SET status = 'PICKING',
                picked_at = COALESCE(picked_at, now()),
                assigned_to_user_id = $1,
                assigned_to_name = $2,
                updated_at = now()
          WHERE shipment_id = $3`,
        [input.actor.id, operatorName, ship.id],
      );
      await appendDispatchShipmentEvent({
        shipmentId: ship.id,
        type: "warehouse.picking_started",
        fromState: ship.state,
        toState: ship.state,
        payload: { operator: operatorName, warehouseCode: whCode },
        actor: `user:${input.actor.email}`,
      });
    } else if (input.nextStatus === "PACKED") {
      const actualKg = input.actualWeightKg ?? null;
      await query(
        `UPDATE dispatch_tasks
            SET status = 'PACKED',
                picked_at = COALESCE(picked_at, now()),
                packed_at = now(),
                assigned_to_user_id = $1,
                assigned_to_name = $2,
                package_count = COALESCE($3, package_count),
                actual_weight_kg = COALESCE($4, actual_weight_kg),
                seal_number = COALESCE($5, seal_number),
                handover_notes = COALESCE($6, handover_notes),
                updated_at = now()
          WHERE shipment_id = $7`,
        [
          input.actor.id,
          operatorName,
          input.packageCount ?? null,
          actualKg,
          input.sealNumber?.trim() || null,
          input.handoverNotes?.trim() || null,
          ship.id,
        ],
      );

      await appendDispatchShipmentEvent({
        shipmentId: ship.id,
        type: "warehouse.packed",
        fromState: ship.state,
        toState: ship.state,
        payload: {
          operator: operatorName,
          packageCount: input.packageCount ?? null,
          actualWeightKg: actualKg,
          sealNumber: input.sealNumber?.trim() || null,
        },
        actor: `user:${input.actor.email}`,
      });

      if (
        declaredWeightKg &&
        actualKg &&
        declaredWeightKg > 0 &&
        Math.abs(actualKg - declaredWeightKg) / declaredWeightKg > 0.2 &&
        Math.abs(actualKg - declaredWeightKg) >= 5
      ) {
        weightVarianceFlagged = true;
        const pct = Math.round((Math.abs(actualKg - declaredWeightKg) / declaredWeightKg) * 100);
        const varianceMsg = `Packed weight (${actualKg} kg) differs from declared weight (${declaredWeightKg} kg) by ${pct}%. Non-blocking operational review flagged.`;
        await query(
          `INSERT INTO exceptions (shipment_id, kind, severity, state, detected_by, summary, detail)
           VALUES ($1, 'WEIGHT_VARIANCE', 'MEDIUM', 'OPEN', $2, $3, $4::jsonb)`,
          [
            ship.id,
            `user:${input.actor.email}`,
            varianceMsg,
            JSON.stringify({ declaredWeightKg, actualWeightKg: actualKg, variancePct: pct }),
          ],
        ).catch(() => {});

        await emitTeamNotification({
          orgId,
          kind: "EXCEPTION_RAISED",
          severity: "WARN",
          targetRoles: ["ADMIN", "DISPATCHER"],
          shipmentId: ship.id,
          shipmentRef: ship.reference,
          orderRef: ship.customer_ref,
          title: `Weight Variance (${pct}%) at Packing: ${ship.reference}`,
          body: varianceMsg,
          actionUrl: `/exceptions`,
          dedupeKey: `weight_variance:${ship.id}`,
          skipExternalFanout: input.skipExternalFanout,
        });
      }
    } else if (input.nextStatus === "SHORT_STOCK") {
      const reason =
        input.shortStockReason?.trim() ||
        `Warehouse team reported insufficient physical stock during picking for ${ship.reference}.`;
      nextShipmentState = "EXCEPTION";
      await query(
        `UPDATE dispatch_tasks
            SET status = 'SHORT_STOCK',
                assigned_to_user_id = $1,
                assigned_to_name = $2,
                handover_notes = $3,
                updated_at = now()
          WHERE shipment_id = $4`,
        [input.actor.id, operatorName, reason, ship.id],
      );
      await query(
        `UPDATE shipments SET state = 'EXCEPTION', version = COALESCE(version, 1) + 1, updated_at = now() WHERE id = $1`,
        [ship.id],
      );
      if (ship.order_id) {
        await query(`UPDATE orders SET state = 'EXCEPTION' WHERE id = $1`, [
          ship.order_id,
        ]).catch(() => {});
      }
      await query(
        `INSERT INTO exceptions (shipment_id, kind, severity, state, detected_by, summary, detail)
         VALUES ($1, 'ALLOCATION_SHORT', 'HIGH', 'OPEN', $2, $3, $4::jsonb)`,
        [ship.id, `user:${input.actor.email}`, reason, JSON.stringify({ operator: operatorName })],
      ).catch(() => {});
      await appendDispatchShipmentEvent({
        shipmentId: ship.id,
        type: "warehouse.short_stock",
        fromState: ship.state,
        toState: "EXCEPTION",
        payload: { reason, operator: operatorName },
        actor: `user:${input.actor.email}`,
      });
      await emitTeamNotification({
        orgId,
        kind: "EXCEPTION_RAISED",
        severity: "HIGH",
        targetRoles: ["ADMIN", "DISPATCHER"],
        shipmentId: ship.id,
        shipmentRef: ship.reference,
        orderRef: ship.customer_ref,
        title: `Short Stock Exception: ${ship.reference}`,
        body: reason,
        actionUrl: `/exceptions`,
        dedupeKey: `short_stock:${ship.id}`,
        skipExternalFanout: input.skipExternalFanout,
      });
    } else if (input.nextStatus === "DISPATCHED") {
      nextShipmentState = "IN_TRANSIT";
      const cleanTracking = input.trackingRef?.trim() || null;
      const cleanNotes = input.handoverNotes?.trim() || null;

      await query(
        `UPDATE dispatch_tasks
            SET status = 'DISPATCHED',
                picked_at = COALESCE(picked_at, now()),
                packed_at = COALESCE(packed_at, now()),
                dispatched_at = now(),
                assigned_to_user_id = $1,
                assigned_to_name = $2,
                package_count = COALESCE($3, package_count),
                actual_weight_kg = COALESCE($4, actual_weight_kg),
                seal_number = COALESCE($5, seal_number),
                tracking_ref = COALESCE($6, tracking_ref),
                handover_notes = COALESCE($7, handover_notes),
                updated_at = now()
          WHERE shipment_id = $8`,
        [
          input.actor.id,
          operatorName,
          input.packageCount ?? null,
          input.actualWeightKg ?? null,
          input.sealNumber?.trim() || null,
          cleanTracking,
          cleanNotes,
          ship.id,
        ],
      );

      await query(
        `UPDATE shipments
            SET state = 'IN_TRANSIT',
                version = COALESCE(version, 1) + 1,
                booking = COALESCE(booking, '{}'::jsonb) || $1::jsonb,
                updated_at = now()
          WHERE id = $2`,
        [
          JSON.stringify({
            dispatched_at: nowIso,
            dispatched_by: operatorName,
            ...(cleanTracking ? { tracking_ref: cleanTracking } : {}),
            ...(input.sealNumber?.trim() ? { seal_number: input.sealNumber.trim() } : {}),
          }),
          ship.id,
        ],
      );

      if (ship.order_id) {
        await query(`UPDATE orders SET state = 'IN_TRANSIT' WHERE id = $1`, [
          ship.order_id,
        ]).catch(() => {});
      }

      await query(
        `UPDATE shipment_legs
            SET state = 'IN_TRANSIT',
                actual_departure = COALESCE(actual_departure, now()),
                updated_at = now()
          WHERE shipment_id = $1
            AND state IN ('PLANNED', 'SOURCING', 'BOOKED', 'AT_ORIGIN')`,
        [ship.id],
      ).catch(() => {});

      // Commit HELD inventory reservations -> CONSUMED and decrement physical on_hand/reserved
      const heldRows = await query<{ id: string; warehouse_id: string; sku: string; quantity: number }>(
        `UPDATE inventory_reservations
            SET state = 'CONSUMED', updated_at = now()
          WHERE shipment_id = $1 AND state = 'HELD'
         RETURNING id, warehouse_id, sku, quantity`,
        [ship.id],
      ).catch(() => []);

      for (const h of heldRows) {
        await query(
          `UPDATE inventory
              SET on_hand = GREATEST(0, on_hand - $1),
                  reserved = GREATEST(0, reserved - $1),
                  updated_at = now()
            WHERE warehouse_id = $2 AND upper(sku) = upper($3)`,
          [h.quantity, h.warehouse_id, h.sku],
        ).catch(() => {});
      }

      await appendDispatchShipmentEvent({
        shipmentId: ship.id,
        type: "warehouse.dispatched",
        fromState: ship.state,
        toState: "IN_TRANSIT",
        payload: {
          operator: operatorName,
          packageCount: input.packageCount ?? null,
          actualWeightKg: input.actualWeightKg ?? null,
          trackingRef: cleanTracking,
          sealNumber: input.sealNumber?.trim() || null,
          handoverNotes: cleanNotes,
        },
        actor: `user:${input.actor.email}`,
      });

      // Enqueue idempotent worker jobs for customer update & tracking kickoff
      await query(
        `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
         VALUES ($1, 'customer.notify', 'PENDING', $2::jsonb, 10, $3)
         ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
        [
          ship.id,
          JSON.stringify({
            milestone: "DISPATCHED",
            shipmentReference: ship.reference,
            trackingRef: cleanTracking,
            dispatchedAt: nowIso,
          }),
          `notify:dispatched:${ship.id}`,
        ],
      ).catch(() => {});

      await query(
        `INSERT INTO work_items (shipment_id, kind, state, payload, priority, dedupe_key)
         VALUES ($1, 'tracking.mark_in_transit', 'PENDING', $2::jsonb, 10, $3)
         ON CONFLICT (org_id, dedupe_key) DO NOTHING`,
        [
          ship.id,
          JSON.stringify({ shipmentReference: ship.reference, dispatchedAt: nowIso }),
          `tracking:in_transit:${ship.id}`,
        ],
      ).catch(() => {});

      // Proactive immediate customer message on Telegram if shipment originated via Telegram contact
      if (!input.skipExternalFanout && ship.origin_contact_id) {
        const contacts = await query<{ channel: string; external_id: string | null }>(
          `SELECT channel, external_id FROM channel_contacts WHERE id = $1 LIMIT 1`,
          [ship.origin_contact_id],
        ).catch(() => []);
        const contact = contacts[0];
        if (contact?.channel === "TELEGRAM" && contact.external_id) {
          const originCity = typeof ship.origin?.city === "string" ? ship.origin.city : "origin";
          const destCity =
            typeof ship.destination?.city === "string" ? ship.destination.city : "destination";
          const msg = `Good news! Your shipment ${ship.reference} (${originCity} -> ${destCity}) has been packed and dispatched.${
            cleanTracking ? ` Tracking Ref: ${cleanTracking}.` : ""
          } Live transit tracking is now active.`;
          const botToken = await getStoredTelegramToken(orgId);
          if (botToken) {
            const sent = await sendTelegramBotMessage(botToken, contact.external_id, msg);
            if (sent.ok) {
              await query(
                `INSERT INTO communications (contact_id, shipment_id, channel, direction, body, delivered_at)
                 VALUES ($1, $2, 'TELEGRAM', 'OUTBOUND', $3, now())`,
                [ship.origin_contact_id, ship.id, msg],
              ).catch(() => {});
            }
          }
        }
      }

      await emitTeamNotification({
        orgId,
        kind: "ORDER_DISPATCHED",
        severity: "INFO",
        targetRoles: ["ADMIN", "DISPATCHER"],
        shipmentId: ship.id,
        shipmentRef: ship.reference,
        orderRef: ship.customer_ref,
        title: `Shipment Dispatched & In Transit: ${ship.reference}`,
        body: `Handed over by ${operatorName}${
          cleanTracking ? ` · Waybill ${cleanTracking}` : ""
        }. Tracking monitor and customer milestone updates are now live.`,
        actionUrl: `/shipments/${encodeURIComponent(ship.reference)}`,
        dedupeKey: `order_dispatched:${ship.id}`,
        skipExternalFanout: input.skipExternalFanout,
      });
    }

    await recordAgentMemory({
      shipmentId: ship.id,
      shipmentRef: ship.reference,
      orderRef: ship.customer_ref,
      agentId: "warehouse-coordination",
      scope:
        input.nextStatus === "DISPATCHED" || input.nextStatus === "SHORT_STOCK"
          ? "TOOL_RESULT"
          : "TASK_HISTORY",
      importance:
        input.nextStatus === "DISPATCHED" || input.nextStatus === "SHORT_STOCK" ? 8 : 6,
      summary: `Warehouse operator ${operatorName} marked ${ship.reference} as ${input.nextStatus}${
        input.packageCount ? ` (${input.packageCount} pkg)` : ""
      }${input.actualWeightKg ? `, ${input.actualWeightKg} kg` : ""}${
        input.trackingRef ? `, ref ${input.trackingRef}` : ""
      }.`,
      payload: {
        status: input.nextStatus,
        shipmentState: nextShipmentState,
        packageCount: input.packageCount ?? null,
        actualWeightKg: input.actualWeightKg ?? null,
        sealNumber: input.sealNumber?.trim() || null,
        trackingRef: input.trackingRef?.trim() || null,
      },
    }).catch(() => {});

    const updatedTask = await getDispatchTaskForShipment(orgId, ship.id);
    if (!updatedTask) {
      throw new Error("Dispatch task updated but could not be reloaded.");
    }
    return {
      task: updatedTask,
      shipmentState: nextShipmentState,
      weightVarianceFlagged,
    };
  });
}

export async function listTeamNotificationsForUser(user: {
  id: string;
  orgId: string;
  role: Role;
}): Promise<{ unreadCount: number; notifications: TeamNotificationRecord[] }> {
  const verifiedOrgId = assertVerifiedOrgId(user.orgId, "listTeamNotificationsForUser");

  if (isUsingLocalStore()) {
    const all = getLocalNotificationsList(verifiedOrgId).filter((n) => {
      if (n.userId && n.userId !== user.id) return false;
      if (user.role === "ADMIN") return true;
      return n.targetRoles.includes(user.role);
    });
    const notifications = all.slice(0, 30).map((n) => ({
      ...n,
      isRead: n.readBy.includes(user.id),
    }));
    return {
      unreadCount: notifications.filter((n) => !n.isRead).length,
      notifications,
    };
  }

  return runWithOrgScope(verifiedOrgId, async () => {
    const rows = await query<{
      id: string;
      org_id: string;
      user_id: string | null;
      kind: TeamNotificationKind;
      severity: TeamNotificationSeverity;
      target_roles: string[];
      target_department: string | null;
      shipment_id: string | null;
      shipment_ref: string | null;
      order_ref: string | null;
      title: string;
      body: string;
      action_url: string | null;
      dedupe_key: string | null;
      read_by: string[] | null;
      created_at: Date;
    }>(
      `SELECT id, org_id, user_id, kind, severity, target_roles, target_department,
              shipment_id, shipment_ref, order_ref, title, body, action_url, dedupe_key, read_by, created_at
         FROM team_notifications
        WHERE (user_id IS NULL OR user_id = $1::uuid)
          AND ($2 = 'ADMIN' OR $2 = ANY(target_roles))
        ORDER BY created_at DESC
        LIMIT 30`,
      [user.id, user.role],
    );

    const notifications: TeamNotificationRecord[] = rows.map((r) => {
      const readBy = Array.isArray(r.read_by) ? r.read_by : [];
      return {
        id: r.id,
        orgId: r.org_id,
        userId: r.user_id,
        kind: r.kind,
        severity: r.severity,
        targetRoles: Array.isArray(r.target_roles) ? r.target_roles : ["ADMIN"],
        targetDepartment: r.target_department,
        shipmentId: r.shipment_id,
        shipmentRef: r.shipment_ref,
        orderRef: r.order_ref,
        title: r.title,
        body: r.body,
        actionUrl: r.action_url,
        dedupeKey: r.dedupe_key,
        readBy,
        isRead: readBy.includes(user.id),
        createdAt: toIso(r.created_at) ?? new Date().toISOString(),
      };
    });

    return {
      unreadCount: notifications.filter((n) => !n.isRead).length,
      notifications,
    };
  });
}

export async function markTeamNotificationsRead(
  user: { id: string; orgId: string; role: Role },
  opts: { ids?: string[]; markAll?: boolean },
): Promise<{ ok: boolean }> {
  const verifiedOrgId = assertVerifiedOrgId(user.orgId, "markTeamNotificationsRead");

  if (isUsingLocalStore()) {
    const idSet = opts.ids ? new Set(opts.ids) : null;
    for (const n of getLocalNotificationsList(verifiedOrgId)) {
      if (opts.markAll || (idSet && idSet.has(n.id))) {
        if (!n.readBy.includes(user.id)) n.readBy.push(user.id);
      }
    }
    return { ok: true };
  }

  await runWithOrgScope(verifiedOrgId, async () => {
    if (opts.markAll) {
      await query(
        `UPDATE team_notifications
            SET read_by = array_append(read_by, $1::uuid)
          WHERE (user_id IS NULL OR user_id = $1::uuid)
            AND ($2 = 'ADMIN' OR $2 = ANY(target_roles))
            AND NOT ($1::uuid = ANY(read_by))`,
        [user.id, user.role],
      );
    } else if (Array.isArray(opts.ids) && opts.ids.length > 0) {
      await query(
        `UPDATE team_notifications
            SET read_by = array_append(read_by, $1::uuid)
          WHERE id = ANY($2::uuid[])
            AND NOT ($1::uuid = ANY(read_by))`,
        [user.id, opts.ids],
      );
    }
  });
  return { ok: true };
}
