import { randomBytes } from "node:crypto";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { recordAudit } from "@/lib/audit";
import { identityQuery } from "@/lib/db";

export const HUMAN_SUPPORT_EMAIL = "support@logisops.com";

export type PlatformEscalationCategory =
  | "SETUP"
  | "BILLING"
  | "BUG"
  | "INTEGRATION"
  | "ACCOUNT"
  | "GENERAL";

export type PlatformEscalationPriority = "NORMAL" | "URGENT";

export interface PlatformHelpTurn {
  role: "user" | "agent";
  text: string;
  at?: string;
  suggestedRoute?: string | null;
  suggestedLabel?: string | null;
}

export interface PlatformSupportTicketRecord {
  id: string;
  ticketRef: string;
  status: string;
  category: PlatformEscalationCategory;
  priority: PlatformEscalationPriority;
  contactName: string | null;
  contactEmail: string;
  orgId: string | null;
  orgName: string | null;
  userId: string | null;
  pagePath: string;
  summary: string;
  createdAt: string;
}

export interface PlatformHelpUserContext {
  id?: string | null;
  orgId?: string | null;
  orgName?: string | null;
  name?: string | null;
  email?: string | null;
  role?: string | null;
}

const ALLOWED_INTERNAL_ROUTES = new Map<string, string>([
  ["/", "Overview"],
  ["/welcome", "Platform overview"],
  ["/login", "Sign in"],
  ["/signup", "Create workspace"],
  ["/support", "Customer Support Hub"],
  ["/track", "Customer Portal Preview"],
  ["/settings", "Settings & Integrations"],
  ["/profile", "Profile & Customer Details"],
  ["/customers", "Customers"],
  ["/orders", "Orders"],
  ["/shipments", "Shipments"],
  ["/planning", "Planning"],
  ["/returns", "Returns & RMA"],
  ["/exceptions", "Exceptions"],
  ["/approvals", "Approvals"],
  ["/carriers", "Carriers"],
  ["/fleet", "Fleet"],
  ["/warehouses", "Warehouses"],
  ["/communications", "Communications"],
  ["/documents", "Documents"],
  ["/analytics", "Analytics"],
  ["/intelligence", "Business Intelligence"],
  ["/tactics", "Logistics Tactics"],
  ["/integrations", "Integrations"],
  ["/api-docs", "API Docs"],
  ["/queue", "Work Queue"],
  ["/activity", "Activity"],
]);

const VALID_CATEGORIES = new Set<PlatformEscalationCategory>([
  "SETUP",
  "BILLING",
  "BUG",
  "INTEGRATION",
  "ACCOUNT",
  "GENERAL",
]);

export function sanitizeInternalRoute(route: string | null | undefined): string | null {
  const raw = (route ?? "").trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return null;
  }
  const cleanPath = raw.split(/[?#]/)[0] ?? "";
  if (ALLOWED_INTERNAL_ROUTES.has(cleanPath)) {
    return cleanPath;
  }
  return null;
}

export function routeLabelFor(route: string | null | undefined): string | null {
  const clean = sanitizeInternalRoute(route);
  if (!clean) return null;
  return ALLOWED_INTERNAL_ROUTES.get(clean) ?? null;
}

export function normalizeCategory(raw: string | null | undefined): PlatformEscalationCategory {
  const upper = (raw ?? "").trim().toUpperCase() as PlatformEscalationCategory;
  return VALID_CATEGORIES.has(upper) ? upper : "GENERAL";
}

export function normalizePriority(raw: string | null | undefined): PlatformEscalationPriority {
  return (raw ?? "").trim().toUpperCase() === "URGENT" ? "URGENT" : "NORMAL";
}

export function generatePlatformTicketRef(): string {
  return `LOPS-${randomBytes(3).toString("hex").toUpperCase()}`;
}

export function detectExplicitHumanRequest(message: string): {
  escalate: boolean;
  category: PlatformEscalationCategory;
} {
  const text = message.trim().toLowerCase();
  if (!text) return { escalate: false, category: "GENERAL" };

  if (
    /\b(human|real person|live agent|support team|talk to (a |someone|support|team)|speak to (a |someone|support|team)|escalate|representative|account manager)\b/.test(
      text,
    )
  ) {
    return { escalate: true, category: "GENERAL" };
  }
  if (/\b(billing|invoice|refund|subscription|charge|pricing dispute|upgrade plan)\b/.test(text)) {
    return { escalate: true, category: "BILLING" };
  }
  if (/\b(locked out|cannot log ?in|can'?t sign ?in|sso|permission error|role locked|account suspended)\b/.test(text)) {
    return { escalate: true, category: "ACCOUNT" };
  }
  if (/\b(500 error|crash|broken|bug|not saving|stuck loading|data missing)\b/.test(text)) {
    return { escalate: true, category: "BUG" };
  }
  return { escalate: false, category: "GENERAL" };
}

export function buildPlatformHelpSystemInstruction(ctx: {
  pathname: string;
  authenticated: boolean;
  orgName?: string | null;
  userRole?: string | null;
}): string {
  return [
    "You are LogisOps Help, the platform support assistant for users operating or evaluating the LogisOps SaaS platform.",
    "",
    "CRITICAL DISTINCTION (NEVER CONFUSE THESE TWO SYSTEMS):",
    "1. YOU ARE LOGISOPS HELP (Platform Support): You assist the LogisOps team's users, workspace operators, admins, and prospective customers with how to use LogisOps, configure workspaces, connect channels, manage accounts, and resolve platform issues. You do NOT track individual freight parcels or book shipments for end-customers.",
    "2. CUSTOMER SUPPORT HUB (/support): That is the workspace feature inside LogisOps where our users manage, test, embed, and configure the customer-facing AI bots (Website Chat widget, WhatsApp Business bot, Telegram bot) that serve THEIR OWN shipping customers.",
    "   - If a user asks how to test or talk like one of their end-customers, or how to configure their Website Chat / WhatsApp / Telegram customer bots, clearly explain that those live in Customer Support Hub (/support) and Settings (/settings), and offer suggestedRoute='/support'.",
    "",
    `Current visitor context: page='${ctx.pathname || "/"}', signedIn=${ctx.authenticated ? "yes" : "no"}${ctx.orgName ? `, workspace='${ctx.orgName}'` : ""}${ctx.userRole ? `, role='${ctx.userRole}'` : ""}.`,
    "",
    "Key LogisOps modules you can guide users to:",
    "- / : Overview control tower KPIs, SLA alerts, map, and live telemetry",
    "- /orders, /shipments, /planning : Order intake, consignment tracking, and 6-factor carrier scoring",
    "- /exceptions, /approvals, /returns : Delay triage, policy spend sign-offs, and RMA reverse logistics",
    "- /carriers, /fleet, /warehouses : Carrier rate cards, vehicles/drivers, and warehouse inventory",
    "- /customers, /profile : Shipper accounts, SLAs, contact details, and operator/company profile",
    "- /support : Customer Support Hub (end-customer inbox, Website Chat / WhatsApp / Telegram bot sandbox, and embeddable widget config)",
    "- /track : Customer Portal Preview (public-safe preview of a workspace's customer self-service view)",
    "- /settings, /integrations, /api-docs : Channel credentials (WhatsApp/Telegram/Gmail), RBAC team invites, ERP/TMS connectors, and API docs",
    "- /signup, /login : Creating or accessing a LogisOps workspace",
    "",
    "When to redirect to a human LogisOps support agent (set shouldEscalate=true):",
    "- The user asks to speak with a human, live agent, or the LogisOps team.",
    "- Billing, plan upgrades, invoicing, refunds, or enterprise contracts.",
    "- Account lockouts, missing workspace access, security concerns, or bug/crash reports you cannot resolve immediately.",
    "- Custom ERP/EDI/telematics onboarding or anything requiring our team's direct intervention.",
    "",
    "Escalation wording rule (CRITICAL):",
    "- When shouldEscalate is false: answer the question directly and do NOT mention human agents or escalation.",
    "- When shouldEscalate is true: clearly state in your reply that you are escalating this to a human agent now so the LogisOps team can look into it directly.",
    "",
    "Response rules:",
    "- Reply in clear, concise plain English (2-4 short sentences).",
    "- Never fabricate shipment tracking numbers, carrier quotes, or tenant customer records.",
    "- When recommending a route, pick only an exact route from the list above.",
  ].join("\n");
}

export function ensureEscalationReplyPhrase(
  reply: string,
  shouldEscalate: boolean,
): string {
  const trimmed = reply.trim();
  if (!shouldEscalate) return trimmed;
  if (/\b(escalat\w*|human agent|support team|handing this (over|off)|connect(ing)? you with (a |our )?(human|team))\b/i.test(trimmed)) {
    return trimmed;
  }
  const suffix =
    "I'm escalating this to a human agent now so our team can take a direct look.";
  return trimmed ? `${trimmed} ${suffix}` : suffix;
}

export interface PlatformHelpAiResult {
  ok: boolean;
  status: number;
  reply?: string;
  suggestedRoute?: string | null;
  suggestedLabel?: string | null;
  shouldEscalate?: boolean;
  escalationCategory?: PlatformEscalationCategory;
  escalationSummary?: string | null;
  error?: string;
}

export async function askPlatformHelp(input: {
  message: string;
  history?: PlatformHelpTurn[];
  pathname?: string;
  user?: PlatformHelpUserContext | null;
}): Promise<PlatformHelpAiResult> {
  const message = input.message.trim().slice(0, 1500);
  if (!message) {
    return { ok: false, status: 400, error: "Please enter a question for LogisOps Help." };
  }

  const pathname = (input.pathname ?? "/").trim().slice(0, 120) || "/";
  const authenticated = Boolean(input.user?.id);
  const explicitSignal = detectExplicitHumanRequest(message);

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    return {
      ok: false,
      status: 503,
      shouldEscalate: true,
      escalationCategory: explicitSignal.category,
      escalationSummary: message.slice(0, 400),
      error:
        "AI assistant key is not configured right now. You can escalate directly to our human support team below.",
    };
  }

  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });

  const historyLines = (Array.isArray(input.history) ? input.history : [])
    .slice(-8)
    .map((t) => `${t.role === "user" ? "User" : "LogisOps Help"}: ${String(t.text ?? "").trim().slice(0, 500)}`)
    .filter(Boolean);

  const prompt = [
    historyLines.length > 0 ? `Recent conversation:\n${historyLines.join("\n")}\n` : "",
    `Latest user message: ${message}`,
  ]
    .filter(Boolean)
    .join("\n");

  const systemInstruction = buildPlatformHelpSystemInstruction({
    pathname,
    authenticated,
    orgName: input.user?.orgName ?? null,
    userRole: input.user?.role ?? null,
  });

  try {
    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: {
              type: Type.STRING,
              description: "Helpful, concise plain-language answer for the LogisOps user.",
            },
            suggestedRoute: {
              type: Type.STRING,
              nullable: true,
              description: "Optional internal route path like /support, /settings, /orders, or null.",
            },
            suggestedLabel: {
              type: Type.STRING,
              nullable: true,
              description: "Short button label for the suggested route, e.g. Open Customer Support Hub.",
            },
            shouldEscalate: {
              type: Type.BOOLEAN,
              description: "True if this issue should be redirected to a human LogisOps support agent.",
            },
            escalationCategory: {
              type: Type.STRING,
              enum: ["SETUP", "BILLING", "BUG", "INTEGRATION", "ACCOUNT", "GENERAL"],
              description: "Best matching support category if escalated.",
            },
            escalationSummary: {
              type: Type.STRING,
              nullable: true,
              description: "1-2 sentence handoff summary for the human support agent.",
            },
          },
          required: ["reply", "shouldEscalate", "escalationCategory"],
        },
      },
    });

    const rawText = (response.text ?? "").trim();
    if (!rawText) {
      return {
        ok: false,
        status: 502,
        shouldEscalate: true,
        escalationCategory: explicitSignal.category,
        escalationSummary: message.slice(0, 400),
        error: "LogisOps Help did not receive a reply. Please escalate to a human agent below.",
      };
    }

    const parsed = JSON.parse(rawText) as {
      reply?: string;
      suggestedRoute?: string | null;
      suggestedLabel?: string | null;
      shouldEscalate?: boolean;
      escalationCategory?: string;
      escalationSummary?: string | null;
    };

    const cleanRoute = sanitizeInternalRoute(parsed.suggestedRoute);
    const cleanLabel =
      cleanRoute && typeof parsed.suggestedLabel === "string" && parsed.suggestedLabel.trim()
        ? parsed.suggestedLabel.trim().slice(0, 48)
        : cleanRoute
          ? `Open ${routeLabelFor(cleanRoute)}`
          : null;

    const shouldEscalate = Boolean(parsed.shouldEscalate) || explicitSignal.escalate;
    const category = explicitSignal.escalate && explicitSignal.category !== "GENERAL"
      ? explicitSignal.category
      : normalizeCategory(parsed.escalationCategory);

    const baseReply =
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "I can help with LogisOps workflows and workspace setup.";

    return {
      ok: true,
      status: 200,
      reply: ensureEscalationReplyPhrase(baseReply, shouldEscalate),
      suggestedRoute: cleanRoute,
      suggestedLabel: cleanLabel,
      shouldEscalate,
      escalationCategory: category,
      escalationSummary:
        typeof parsed.escalationSummary === "string" && parsed.escalationSummary.trim()
          ? parsed.escalationSummary.trim().slice(0, 600)
          : message.slice(0, 400),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    const status =
      /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
        ? 429
        : /403|401|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)
          ? 503
          : 502;
    return {
      ok: false,
      status,
      shouldEscalate: true,
      escalationCategory: explicitSignal.category,
      escalationSummary: message.slice(0, 400),
      error:
        status === 429
          ? "LogisOps Help is busy right now. You can retry shortly or create a human support ticket below."
          : "Unable to reach LogisOps Help AI right now. You can escalate directly to our human support team below.",
    };
  }
}

let ticketTableReady = false;

async function ensurePlatformTicketsTable(): Promise<void> {
  if (ticketTableReady) return;
  await identityQuery(
    `CREATE TABLE IF NOT EXISTS platform_support_tickets (
       id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
       ticket_ref text NOT NULL,
       status text NOT NULL DEFAULT 'OPEN',
       category text NOT NULL DEFAULT 'GENERAL',
       priority text NOT NULL DEFAULT 'NORMAL',
       contact_name text,
       contact_email text NOT NULL,
       org_id uuid,
       org_name text,
       user_id uuid,
       page_path text NOT NULL DEFAULT '/',
       transcript jsonb NOT NULL DEFAULT '[]'::jsonb,
       summary text NOT NULL,
       created_at timestamptz NOT NULL DEFAULT now()
     )`,
  );
  ticketTableReady = true;
}

export async function createPlatformSupportTicket(input: {
  contactName?: string | null;
  contactEmail: string;
  category?: string | null;
  priority?: string | null;
  summary: string;
  pagePath?: string | null;
  transcript?: PlatformHelpTurn[];
  user?: PlatformHelpUserContext | null;
}): Promise<PlatformSupportTicketRecord> {
  await ensurePlatformTicketsTable();

  const ticketRef = generatePlatformTicketRef();
  const category = normalizeCategory(input.category);
  const priority = normalizePriority(input.priority);
  const contactEmail = input.contactEmail.trim().toLowerCase().slice(0, 160);
  const contactName = (input.contactName ?? input.user?.name ?? "").trim().slice(0, 120) || null;
  const orgId = input.user?.orgId?.trim() || null;
  const orgName = (input.user?.orgName ?? "").trim().slice(0, 160) || null;
  const userId = input.user?.id?.trim() || null;
  const pagePath = (input.pagePath ?? "/").trim().slice(0, 140) || "/";
  const summary = input.summary.trim().slice(0, 2000);

  const safeTranscript = (Array.isArray(input.transcript) ? input.transcript : [])
    .slice(-12)
    .map((turn) => ({
      role: turn.role === "agent" ? "agent" : "user",
      text: String(turn.text ?? "").trim().slice(0, 600),
      ...(turn.at ? { at: String(turn.at).slice(0, 40) } : {}),
    }))
    .filter((t) => t.text.length > 0);

  const rows = await identityQuery<{
    id: string;
    ticket_ref: string;
    status: string;
    category: string;
    priority: string;
    contact_name: string | null;
    contact_email: string;
    org_id: string | null;
    org_name: string | null;
    user_id: string | null;
    page_path: string;
    summary: string;
    created_at: Date | string;
  }>(
    `INSERT INTO platform_support_tickets
       (ticket_ref, status, category, priority, contact_name, contact_email,
        org_id, org_name, user_id, page_path, transcript, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12)
     RETURNING id, ticket_ref, status, category, priority, contact_name, contact_email,
               org_id, org_name, user_id, page_path, summary, created_at`,
    [
      ticketRef,
      "OPEN",
      category,
      priority,
      contactName,
      contactEmail,
      orgId,
      orgName,
      userId,
      pagePath,
      JSON.stringify(safeTranscript),
      summary,
    ],
  );

  const row = rows[0];
  if (orgId) {
    await recordAudit({
      actor: contactEmail,
      actorType: "USER",
      orgId,
      action: "PLATFORM_SUPPORT_ESCALATED",
      entityType: `ticket:${ticketRef}`,
      after: { category, priority, pagePath },
    }).catch(() => {});
  }

  return {
    id: row?.id ?? ticketRef,
    ticketRef: row?.ticket_ref ?? ticketRef,
    status: row?.status ?? "OPEN",
    category: normalizeCategory(row?.category ?? category),
    priority: normalizePriority(row?.priority ?? priority),
    contactName: row?.contact_name ?? contactName,
    contactEmail: row?.contact_email ?? contactEmail,
    orgId: row?.org_id ?? orgId,
    orgName: row?.org_name ?? orgName,
    userId: row?.user_id ?? userId,
    pagePath: row?.page_path ?? pagePath,
    summary: row?.summary ?? summary,
    createdAt: row?.created_at
      ? new Date(row.created_at).toISOString()
      : new Date().toISOString(),
  };
}

export async function listUserPlatformTickets(
  userId: string,
  orgId: string | null,
  limit = 10,
): Promise<PlatformSupportTicketRecord[]> {
  await ensurePlatformTicketsTable();
  const rows = await identityQuery<{
    id: string;
    ticket_ref: string;
    status: string;
    category: string;
    priority: string;
    contact_name: string | null;
    contact_email: string;
    org_id: string | null;
    org_name: string | null;
    user_id: string | null;
    page_path: string;
    summary: string;
    created_at: Date | string;
  }>(
    `SELECT id, ticket_ref, status, category, priority, contact_name, contact_email,
            org_id, org_name, user_id, page_path, summary, created_at
       FROM platform_support_tickets
      WHERE (user_id = $1 OR ($2::uuid IS NOT NULL AND org_id = $2))
      ORDER BY created_at DESC
      LIMIT $3`,
    [userId, orgId, limit],
  );

  return rows.map((row) => ({
    id: row.id,
    ticketRef: row.ticket_ref,
    status: row.status,
    category: normalizeCategory(row.category),
    priority: normalizePriority(row.priority),
    contactName: row.contact_name,
    contactEmail: row.contact_email,
    orgId: row.org_id,
    orgName: row.org_name,
    userId: row.user_id,
    pagePath: row.page_path,
    summary: row.summary,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}
