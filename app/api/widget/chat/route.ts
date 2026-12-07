import { NextRequest, NextResponse } from "next/server";
import { processOmnichannelSupportTurn } from "@/lib/agents/autonomous";
import { query, runWithOrgScope, systemIdentityQuery } from "@/lib/db";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";

export const dynamic = "force-dynamic";

interface WidgetConnRow {
  org_id: string;
  enabled: boolean;
  config: Record<string, unknown> | null;
}

async function resolveWidgetConnection(siteKey: string): Promise<WidgetConnRow | null> {
  const key = siteKey.trim();
  if (!key) return null;
  const rows = await systemIdentityQuery<WidgetConnRow>(
    `SELECT org_id, enabled, config
       FROM channel_connections
      WHERE channel = 'WIDGET'
        AND config->>'site_key' = $1
      LIMIT 1`,
    [key],
  );
  const row = rows[0];
  if (!row) return null;
  const cfgSiteKey = typeof row.config?.site_key === "string" ? row.config.site_key.trim() : "";
  if (cfgSiteKey && cfgSiteKey !== key) return null;
  return row;
}

function isOriginAllowed(req: NextRequest, config: Record<string, unknown> | null): string | null {
  const rawOrigin = req.headers.get("origin")?.trim() || "";
  const allowedRaw =
    typeof config?.allowed_origins === "string" ? config.allowed_origins.trim() : "";
  if (!allowedRaw) {
    return rawOrigin || "*";
  }
  const allowlist = allowedRaw
    .split(/[,\s]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length === 0) return rawOrigin || "*";
  if (!rawOrigin) {
    // Allow direct server-to-server or same-origin calls with matching referer/host
    return req.nextUrl.origin;
  }
  const normalized = rawOrigin.toLowerCase();
  if (normalized === req.nextUrl.origin.toLowerCase() || allowlist.includes(normalized)) {
    return rawOrigin;
  }
  return null;
}

function corsHeaders(allowOrigin: string): HeadersInit {
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: NextRequest) {
  const reqOrigin = req.headers.get("origin") || "*";
  return new NextResponse(null, { status: 204, headers: corsHeaders(reqOrigin) });
}

export async function GET(req: NextRequest) {
  const siteKey = req.nextUrl.searchParams.get("siteKey")?.trim() || "";
  if (!siteKey) {
    return NextResponse.json({ error: "siteKey query parameter is required." }, { status: 400 });
  }

  const conn = await resolveWidgetConnection(siteKey);
  if (!conn || !conn.enabled) {
    return NextResponse.json(
      { error: "Website chat widget is not enabled for this siteKey." },
      { status: 404 },
    );
  }

  const allowedOrigin = isOriginAllowed(req, conn.config);
  if (!allowedOrigin) {
    return NextResponse.json(
      { error: "Origin is not authorized for this widget siteKey." },
      { status: 403 },
    );
  }

  const sessionKey = req.nextUrl.searchParams.get("sessionKey")?.trim() || "";
  let turns: Array<{ role: string; text: string; at: string }> = [];

  if (sessionKey) {
    turns = await runWithOrgScope(conn.org_id, async () => {
      const contacts = await query<{ id: string }>(
        `SELECT id FROM channel_contacts WHERE channel = 'WIDGET' AND external_id = $1 LIMIT 1`,
        [sessionKey],
      );
      if (!contacts[0]?.id) return [];
      const msgs = await query<{ direction: string; body: string; created_at: Date }>(
        `SELECT direction, body, created_at
           FROM communications
          WHERE channel = 'WIDGET' AND contact_id = $1
          ORDER BY created_at
          LIMIT 50`,
        [contacts[0].id],
      );
      return msgs.map((m) => ({
        role: m.direction === "INBOUND" ? "customer" : "agent",
        text: m.body,
        at: new Date(m.created_at).toISOString(),
      }));
    });
  }

  const cfg = conn.config ?? {};
  return NextResponse.json(
    {
      ok: true,
      botName: typeof cfg.bot_name === "string" && cfg.bot_name ? cfg.bot_name : "LogisOps Support",
      welcomeMessage:
        typeof cfg.welcome_message === "string" && cfg.welcome_message
          ? cfg.welcome_message
          : "Ask about your shipment status, place a new order, or request a route update.",
      turns,
    },
    { headers: corsHeaders(allowedOrigin) },
  );
}

export async function POST(req: NextRequest) {
  let body: { siteKey?: string; sessionKey?: string; message?: string; reference?: string };
  try {
    body = (await req.json()) as {
      siteKey?: string;
      sessionKey?: string;
      message?: string;
      reference?: string;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const siteKey = body.siteKey?.trim() || "";
  if (!siteKey) {
    return NextResponse.json({ error: "siteKey is required." }, { status: 400 });
  }

  const conn = await resolveWidgetConnection(siteKey);
  if (!conn || !conn.enabled) {
    return NextResponse.json(
      { error: "Website chat widget is not enabled for this siteKey." },
      { status: 404 },
    );
  }

  const allowedOrigin = isOriginAllowed(req, conn.config);
  if (!allowedOrigin) {
    return NextResponse.json(
      { error: "Origin is not authorized for this widget siteKey." },
      { status: 403 },
    );
  }

  const rate = await checkDistributedTenantRateLimit(
    conn.org_id,
    "widget:chat",
    60,
    60_000,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please try again shortly." },
      { status: 429, headers: corsHeaders(allowedOrigin) },
    );
  }

  const sessionKey = body.sessionKey?.trim() || `widget_${Date.now()}`;
  const out = await processOmnichannelSupportTurn({
    sourceChannel: "WIDGET",
    externalId: sessionKey,
    displayName: `Widget ${sessionKey.slice(0, 12)}`,
    message: body.message ?? "",
    reference: body.reference,
    orgId: conn.org_id,
    actorEmail: "widget@public",
    allowMutations: true,
  });

  return NextResponse.json(
    out,
    {
      status: out.ok ? 200 : out.forbidden ? 403 : 400,
      headers: corsHeaders(allowedOrigin),
    },
  );
}
