"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { may, requireUser } from "@/lib/auth";
import { query } from "@/lib/db";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface SaveCustomerWidgetConfigResult {
  ok: boolean;
  message: string;
  siteKey?: string;
}

export async function saveCustomerWidgetConfigAction(input: {
  botName: string;
  welcomeMessage: string;
  escalationEmail: string;
  allowedOrigins: string;
  enabled: boolean;
}): Promise<SaveCustomerWidgetConfigResult> {
  const user = await requireUser();
  if (!may(user.role, "ADMINISTER")) {
    return {
      ok: false,
      message: "Only workspace administrators can update customer bot settings.",
    };
  }

  const botName = input.botName.trim().slice(0, 80) || `${user.orgName} Support`;
  const welcomeMessage =
    input.welcomeMessage.trim().slice(0, 280) ||
    "Ask about your shipment status, place a new order, or request a route update.";
  const escalationEmail = input.escalationEmail.trim().slice(0, 160);
  if (escalationEmail && !EMAIL_RE.test(escalationEmail)) {
    return {
      ok: false,
      message: "Please enter a valid escalation email address or leave it blank.",
    };
  }

  const allowedOrigins = input.allowedOrigins
    .split(/[,\n]+/)
    .map((item) => item.trim())
    .filter((item) => {
      if (!item) return false;
      try {
        const u = new URL(item);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    })
    .slice(0, 10)
    .join(", ");

  const existing = await query<{ config: Record<string, unknown> }>(
    `SELECT config FROM channel_connections WHERE channel = 'WIDGET' LIMIT 1`,
  );
  const currentConfig = existing[0]?.config ?? {};
  const existingSiteKey =
    typeof currentConfig.site_key === "string" && currentConfig.site_key.trim()
      ? currentConfig.site_key.trim()
      : `lops_site_${randomBytes(10).toString("hex")}`;

  const nextConfig = {
    ...currentConfig,
    site_key: existingSiteKey,
    bot_name: botName,
    welcome_message: welcomeMessage,
    escalation_email: escalationEmail,
    allowed_origins: allowedOrigins,
  };

  await query(
    `UPDATE channel_connections
        SET config = $1::jsonb,
            state = 'VERIFIED',
            enabled = $2,
            verified_at = COALESCE(verified_at, now()),
            last_error = NULL
      WHERE channel = $3`,
    [JSON.stringify(nextConfig), Boolean(input.enabled), "WIDGET"],
  );

  await recordAudit({
    actor: user.email,
    actorType: "USER",
    orgId: user.orgId,
    action: "CHANNEL_CONFIGURED",
    entityType: "channel:WIDGET",
    after: {
      botName,
      enabled: Boolean(input.enabled),
      allowedOriginsCount: allowedOrigins ? allowedOrigins.split(",").length : 0,
    },
  });

  revalidatePath("/support");
  revalidatePath("/settings");

  return {
    ok: true,
    message: "Website chat bot configuration saved.",
    siteKey: existingSiteKey,
  };
}
