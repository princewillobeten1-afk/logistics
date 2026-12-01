"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { recordAudit } from "@/lib/audit";
import {
  currentUser,
  isHttpsRequest,
  may,
  requireUser,
  shouldUsePartitionedCookie,
} from "@/lib/auth";
import {
  configureTelegramChannelInDb,
  ensureTelegramPollerRunning,
  syncTelegramUpdatesNow,
  triggerTelegramPollNow,
} from "@/lib/channels/telegram";
import { isUsingLocalStore, query, runWithOrgScope } from "@/lib/db";
import { sealWebhookSecret, unsealWebhookSecret } from "@/lib/integrations/security";

const TELEGRAM_CONTINUITY_COOKIE = "logistics_tg_bot";

interface SealedTelegramContinuity {
  orgId: string;
  sealedCredentials: string;
  username: string;
  botName: string;
  enabled: boolean;
  verifiedAtIso: string;
}

async function setTelegramContinuityCookie(
  payload: SealedTelegramContinuity | null,
): Promise<void> {
  try {
    const jar = await cookies();
    const head = await headers();
    const isHttps = isHttpsRequest(head);
    const partitioned = shouldUsePartitionedCookie(head);
    const crossSite = isHttps && partitioned;

    if (!payload) {
      jar.set(TELEGRAM_CONTINUITY_COOKIE, "", {
        httpOnly: true,
        sameSite: crossSite ? "none" : "lax",
        secure: isHttps,
        path: "/",
        maxAge: 0,
      });
      return;
    }

    const sealed = sealWebhookSecret(JSON.stringify(payload), {
      allowDerivedKey: true,
    });
    jar.set(TELEGRAM_CONTINUITY_COOKIE, sealed, {
      httpOnly: true,
      sameSite: crossSite ? "none" : "lax",
      secure: isHttps,
      path: "/",
      maxAge: 30 * 86_400,
    });
  } catch {
    // Non-fatal if cookies cannot be mutated in current context
  }
}

export async function hydrateTelegramFromContinuityCookie(orgId: string): Promise<void> {
  if (!isUsingLocalStore() || !orgId || orgId.startsWith("sim-sandbox-qa-")) return;
  try {
    const user = await currentUser();
    if (!user || user.orgId !== orgId) return;
    ensureTelegramPollerRunning();
    const jar = await cookies();
    const raw = jar.get(TELEGRAM_CONTINUITY_COOKIE)?.value;
    if (!raw) return;
    const unsealed = unsealWebhookSecret(raw);
    const parsed = JSON.parse(unsealed) as Partial<SealedTelegramContinuity>;
    if (
      !parsed ||
      typeof parsed.sealedCredentials !== "string" ||
      !parsed.sealedCredentials
    ) {
      return;
    }

    let hydrated = false;
    await runWithOrgScope(orgId, async () => {
      const rows = await query<{ state: string; has_credentials?: boolean }>(
        `SELECT state, (credentials IS NOT NULL) AS has_credentials
           FROM channel_connections
          WHERE channel = 'TELEGRAM'
          LIMIT 1`,
      );
      if (rows[0]?.state === "VERIFIED" && rows[0]?.has_credentials) {
        return;
      }
      const cleanConfig = {
        username: parsed.username ?? "",
        bot_name: parsed.botName ?? "Support Bot",
        link: parsed.username ? `https://t.me/${parsed.username}` : undefined,
        delivery: "polling",
      };
      await query(
        `UPDATE channel_connections
            SET credentials = $1,
                config = $2::jsonb,
                state = $3,
                verified_at = CASE WHEN $4::boolean THEN now() ELSE verified_at END,
                last_error = $5,
                enabled = CASE WHEN $6::boolean THEN true ELSE false END
          WHERE channel = $7`,
        [
          Buffer.from(parsed.sealedCredentials!, "utf8"),
          JSON.stringify(cleanConfig),
          "VERIFIED",
          true,
          null,
          parsed.enabled !== false,
          "TELEGRAM",
        ],
      );
      hydrated = true;
    });

    if (hydrated) {
      triggerTelegramPollNow();
    }
  } catch {
    // Ignore malformed continuity cookie
  }
}

async function enqueueChannelWork(
  channel: string,
  key: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await query(
    `INSERT INTO work_items (kind, payload, priority, dedupe_key)
     VALUES ('channels.configure', $1, 1, $2)
     ON CONFLICT (org_id, dedupe_key) DO UPDATE SET payload = EXCLUDED.payload,
                                                    state = 'PENDING',
                                                    run_after = now(),
                                                    attempts = 0`,
    [JSON.stringify({ channel, ...payload }), key],
  );
}

export async function saveChannel(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "ADMINISTER")) return;

  const channel = String(formData.get("channel") ?? "").trim().toUpperCase();
  if (!channel) return;

  const submitted: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (key === "channel" || key === "action") continue;
    submitted[key] = String(value);
  }

  try {
    if (channel === "TELEGRAM") {
      await hydrateTelegramFromContinuityCookie(user.orgId);
      const res = await configureTelegramChannelInDb({
        orgId: user.orgId,
        fields: submitted,
      });

      if (res.ok && res.sealedCredentials) {
        await setTelegramContinuityCookie({
          orgId: user.orgId,
          sealedCredentials: res.sealedCredentials,
          username: res.username ?? "",
          botName: res.botName ?? "Support Bot",
          enabled: true,
          verifiedAtIso: new Date().toISOString(),
        });
      }

      await recordAudit({
        actor: user.email,
        orgId: user.orgId,
        action: res.ok ? "CHANNEL_CONFIGURED" : "CHANNEL_CONFIGURATION_FAILED",
        entityType: "channel",
        after: {
          channel,
          ok: res.ok,
          username: res.username ?? null,
          fields: Object.keys(submitted),
        },
      });

      if (res.ok) {
        triggerTelegramPollNow();
        await syncTelegramUpdatesNow({ orgId: user.orgId, longPollTimeoutSec: 0 });
      }

      revalidatePath("/settings");
      revalidatePath("/support");
      return;
    }

    await enqueueChannelWork(channel, `channel-config:${channel}`, {
      action: "save",
      fields: submitted,
    });

    await recordAudit({
      actor: user.email,
      orgId: user.orgId,
      action: "CHANNEL_CONFIGURED",
      entityType: "channel",
      after: { channel, fields: Object.keys(submitted) },
    });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Could not save channel configuration.";
    try {
      await runWithOrgScope(user.orgId, async () => {
        await query(
          `UPDATE channel_connections
              SET last_error = $1, state = 'ERROR', enabled = false
            WHERE channel = $2`,
          [msg, channel],
        );
      });
    } catch {
      // Ignore secondary error logging failure
    }
  }

  revalidatePath("/settings");
  revalidatePath("/support");
}

export async function toggleChannel(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "ADMINISTER")) return;

  const channel = String(formData.get("channel") ?? "").trim().toUpperCase();
  const enable = String(formData.get("enable")) === "true";
  if (!channel) return;

  try {
    if (channel === "TELEGRAM") {
      await hydrateTelegramFromContinuityCookie(user.orgId);
      await runWithOrgScope(user.orgId, async () => {
        await query(
          `UPDATE channel_connections SET enabled = $1 WHERE channel = $2`,
          [enable, channel],
        );
      });
      if (enable) {
        triggerTelegramPollNow();
        await syncTelegramUpdatesNow({ orgId: user.orgId, longPollTimeoutSec: 0 });
      }
    } else {
      await enqueueChannelWork(channel, `channel-toggle:${channel}`, {
        action: enable ? "enable" : "disable",
      });
    }

    await recordAudit({
      actor: user.email,
      orgId: user.orgId,
      action: enable ? "CHANNEL_CONFIGURED" : "CHANNEL_DISABLED",
      entityType: "channel",
      after: { channel, enabled: enable },
    });
  } catch {
    // Non-fatal toggle error
  }

  revalidatePath("/settings");
  revalidatePath("/support");
}

export async function disconnectChannel(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "ADMINISTER")) return;

  const channel = String(formData.get("channel") ?? "").trim().toUpperCase();
  if (!channel) return;

  try {
    if (channel === "TELEGRAM") {
      await setTelegramContinuityCookie(null);
      await runWithOrgScope(user.orgId, async () => {
        await query(
          `UPDATE channel_connections
              SET credentials = NULL,
                  config = '{}'::jsonb,
                  enabled = false,
                  state = 'UNCONFIGURED',
                  verified_at = NULL,
                  last_error = NULL,
                  cursor = NULL
            WHERE channel = $1`,
          [channel],
        );
      });
    } else {
      await enqueueChannelWork(channel, `channel-disconnect:${channel}`, {
        action: "disconnect",
      });
    }

    await recordAudit({
      actor: user.email,
      orgId: user.orgId,
      action: "CHANNEL_DISABLED",
      entityType: "channel",
      after: { channel, disconnected: true },
    });
  } catch {
    // Non-fatal disconnect error
  }

  revalidatePath("/settings");
  revalidatePath("/support");
}

export async function syncTelegramChannel(): Promise<void> {
  const user = await requireUser();
  if (!may(user.role, "ADMINISTER")) return;
  try {
    await hydrateTelegramFromContinuityCookie(user.orgId);
    triggerTelegramPollNow();
    await syncTelegramUpdatesNow({ orgId: user.orgId, longPollTimeoutSec: 0 });
  } catch {
    // Non-fatal sync error
  }
  revalidatePath("/settings");
  revalidatePath("/support");
}

export type ChannelRow = {
  channel: string;
  display_name: string;
  state: string;
  enabled: boolean;
  config: Record<string, unknown>;
  has_credentials: boolean;
  verified_at: Date | null;
  last_inbound_at: Date | null;
  last_error: string | null;
};

/** Never selects `credentials`. The ciphertext has no business leaving the
 *  database, and a query that cannot fetch it cannot leak it. */
export async function listChannels(): Promise<ChannelRow[]> {
  const user = await currentUser();
  if (!user) return [];
  try {
    if (user.orgId) {
      await hydrateTelegramFromContinuityCookie(user.orgId);
    }
  } catch {
    // Safe fallback outside request scope
  }
  return query<ChannelRow>(
    `SELECT channel, display_name, state, enabled, config,
            (credentials IS NOT NULL) AS has_credentials,
            verified_at, last_inbound_at, last_error
       FROM channel_connections
      ORDER BY array_position(ARRAY['TELEGRAM','WHATSAPP','GMAIL','WIDGET'], channel)`,
  );
}

export async function pendingChannelWork(): Promise<number> {
  const user = await currentUser();
  if (!user) return 0;
  const [row] = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM work_items
      WHERE kind = 'channels.configure' AND state IN ('PENDING','RUNNING')`,
  );
  return Number(row?.n ?? 0);
}

