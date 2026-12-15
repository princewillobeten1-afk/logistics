import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { processOmnichannelSupportTurn } from "@/lib/agents/autonomous";
import { systemIdentityQuery } from "@/lib/db";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";

export const dynamic = "force-dynamic";

interface WidgetConfigRow {
  org_id: string;
  enabled: boolean;
  config: Record<string, unknown> | null;
}

async function resolveWidgetBySiteKey(siteKey: string): Promise<WidgetConfigRow | null> {
  const trimmed = siteKey.trim();
  if (!trimmed || trimmed.length > 128) return null;
  const rows = await systemIdentityQuery<WidgetConfigRow>(
    `SELECT org_id, enabled, config
       FROM channel_connections
      WHERE channel = 'WIDGET'
        AND config->>'site_key' = $1
      LIMIT 1`,
    [trimmed],
  );
  return rows[0] ?? null;
}

function parseAllowedOrigins(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  return raw
    .split(/[,\n]+/)
    .map((item) => item.trim().replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
}

function isOriginAllowed(req: NextRequest, allowedOrigins: string[]): boolean {
  if (allowedOrigins.length === 0) return true;
  const reqOrigin = (req.headers.get("origin") ?? "").trim().replace(/\/+$/, "").toLowerCase();
  if (!reqOrigin) return true;
  if (reqOrigin === req.nextUrl.origin.toLowerCase()) return true;
  return allowedOrigins.includes(reqOrigin);
}

function corsHeaders(req: NextRequest, allowedOrigins: string[]): Record<string, string> {
  const reqOrigin = req.headers.get("origin")?.trim() || "";
  if (!reqOrigin) return {};
  if (isOriginAllowed(req, allowedOrigins)) {
    return {
      "Access-Control-Allow-Origin": reqOrigin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    };
  }
  return {};
}

export async function OPTIONS(req: NextRequest) {
  const siteKey = req.nextUrl.searchParams.get("siteKey") ?? "";
  const row = siteKey ? await resolveWidgetBySiteKey(siteKey) : null;
  const allowed = parseAllowedOrigins(row?.config?.allowed_origins);
  return new NextResponse(null, { status: 204, headers: corsHeaders(req, allowed) });
}

export async function GET(req: NextRequest) {
  const siteKey = (req.nextUrl.searchParams.get("siteKey") ?? "").trim();
  if (!siteKey) {
    return NextResponse.json({ error: "siteKey is required." }, { status: 400 });
  }

  const row = await resolveWidgetBySiteKey(siteKey);
  if (!row) {
    return NextResponse.json({ error: "Widget siteKey not found." }, { status: 404 });
  }

  const allowed = parseAllowedOrigins(row.config?.allowed_origins);
  const headers = corsHeaders(req, allowed);
  if (!isOriginAllowed(req, allowed)) {
    return NextResponse.json({ error: "Origin not allowed for this widget." }, { status: 403, headers });
  }

  const cfg = row.config ?? {};
  return NextResponse.json(
    {
      ok: true,
      enabled: Boolean(row.enabled),
      botName: typeof cfg.bot_name === "string" && cfg.bot_name.trim() ? cfg.bot_name : "Logistics Support",
      welcomeMessage:
        typeof cfg.welcome_message === "string" && cfg.welcome_message.trim()
          ? cfg.welcome_message
          : "Ask about your shipment status, place a new order, or request a route update.",
    },
    { status: 200, headers },
  );
}

export async function POST(req: NextRequest) {
  let body: {
    siteKey?: unknown;
    sessionKey?: unknown;
    message?: unknown;
    reference?: unknown;
    displayName?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Malformed JSON request body." }, { status: 400 });
  }

  const siteKey = typeof body.siteKey === "string" ? body.siteKey.trim() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!siteKey) {
    return NextResponse.json({ error: "siteKey is required." }, { status: 400 });
  }
  if (!message) {
    return NextResponse.json({ error: "Message is required." }, { status: 400 });
  }

  const row = await resolveWidgetBySiteKey(siteKey);
  if (!row) {
    return NextResponse.json({ error: "Widget siteKey not found." }, { status: 404 });
  }

  const allowed = parseAllowedOrigins(row.config?.allowed_origins);
  const headers = corsHeaders(req, allowed);
  if (!isOriginAllowed(req, allowed)) {
    return NextResponse.json({ error: "Origin not allowed for this widget." }, { status: 403, headers });
  }
  if (!row.enabled) {
    return NextResponse.json(
      { error: "This website chat widget is currently disabled." },
      { status: 403, headers },
    );
  }

  const rate = await checkDistributedTenantRateLimit(row.org_id, "widget:chat", 60, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many messages. Please wait a moment and try again." },
      { status: 429, headers },
    );
  }

  const rawSession =
    typeof body.sessionKey === "string" && body.sessionKey.trim()
      ? body.sessionKey.trim().replace(/[^a-zA-Z0-9._:-]/g, "").slice(0, 64)
      : "anon";
  const displayName =
    typeof body.displayName === "string" && body.displayName.trim()
      ? body.displayName.trim().slice(0, 80)
      : "Website Visitor";
  const reference =
    typeof body.reference === "string" && body.reference.trim()
      ? body.reference.trim().slice(0, 48)
      : null;

  const out = await processOmnichannelSupportTurn({
    sourceChannel: "WIDGET",
    externalId: `widget:${rawSession}`,
    displayName,
    message,
    reference,
    orgId: row.org_id,
    actorEmail: "widget@customer.external",
    allowMutations: true,
  });

  if (!out.ok) {
    return NextResponse.json(
      { ok: false, error: out.error ?? "Unable to process message." },
      { status: out.forbidden ? 403 : 400, headers },
    );
  }

  revalidatePath("/support");
  revalidatePath("/orders");
  revalidatePath("/shipments");
  revalidatePath("/planning");
  revalidatePath("/exceptions");
  revalidatePath("/queue");
  revalidatePath("/activity");

  return NextResponse.json(
    {
      ok: true,
      reply: out.reply,
      activeReference: out.reference ?? out.autonomous?.shipmentReference ?? null,
      orderReference: out.orderReference ?? out.autonomous?.orderReference ?? null,
      shipmentReference: out.autonomous?.shipmentReference ?? out.reference ?? null,
    },
    { status: 200, headers },
  );
}
