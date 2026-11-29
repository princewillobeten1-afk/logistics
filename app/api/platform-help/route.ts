import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import {
  askPlatformHelp,
  createPlatformSupportTicket,
  HUMAN_SUPPORT_EMAIL,
  listUserPlatformTickets,
  type PlatformHelpTurn,
} from "@/lib/platform-help";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { checkTenantRateLimit } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

function clientRateKey(req: NextRequest, userId?: string | null): string {
  if (userId) return `user:${userId}`;
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `ip:${fwd || realIp || "anonymous"}`;
}

export async function GET() {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ authenticated: false, tickets: [] });
  }
  const tickets = await listUserPlatformTickets(user.id, user.orgId, 8);
  return NextResponse.json({ authenticated: true, tickets });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Invalid request origin." },
      { status: 403 },
    );
  }

  const user = await currentUser();
  const rate = checkTenantRateLimit(
    "platform-help",
    clientRateKey(req, user?.id),
    25,
    60_000,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        shouldEscalate: true,
        error: `Too many requests. Try again in ${rate.retryAfterSec}s.`,
      },
      { status: 429 },
    );
  }

  let body: {
    message?: unknown;
    pathname?: unknown;
    history?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 1500) {
    return NextResponse.json(
      { ok: false, error: "Please enter a message up to 1,500 characters." },
      { status: 400 },
    );
  }

  const pathname =
    typeof body.pathname === "string" ? body.pathname.trim().slice(0, 120) : "/";

  const history: PlatformHelpTurn[] = Array.isArray(body.history)
    ? body.history
        .slice(-10)
        .filter(
          (item): item is { role?: unknown; text?: unknown } =>
            Boolean(item && typeof item === "object"),
        )
        .map((item) => ({
          role: item.role === "agent" ? ("agent" as const) : ("user" as const),
          text: typeof item.text === "string" ? item.text.slice(0, 600) : "",
        }))
        .filter((item) => item.text.trim().length > 0)
    : [];

  const result = await askPlatformHelp({
    message,
    history,
    pathname,
    user: user
      ? {
          id: user.id,
          orgId: user.orgId,
          orgName: user.orgName,
          name: user.name,
          email: user.email,
          role: user.role,
        }
      : null,
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        ok: false,
        shouldEscalate: Boolean(result.shouldEscalate),
        escalationCategory: result.escalationCategory ?? "GENERAL",
        escalationSummary: result.escalationSummary ?? message.slice(0, 400),
        error: result.error ?? "Unable to answer right now.",
      },
      { status: result.status },
    );
  }

  // When the AI determines a signed-in user's issue requires a human agent,
  // automatically create the persisted escalation ticket immediately.
  if (result.shouldEscalate && user?.email) {
    const transcript: PlatformHelpTurn[] = [
      ...history,
      { role: "user", text: message },
      ...(result.reply ? [{ role: "agent" as const, text: result.reply }] : []),
    ];
    const ticket = await createPlatformSupportTicket({
      contactName: user.name,
      contactEmail: user.email,
      category: result.escalationCategory ?? "GENERAL",
      priority: result.escalationCategory === "BUG" || result.escalationCategory === "ACCOUNT" ? "URGENT" : "NORMAL",
      summary: result.escalationSummary ?? message.slice(0, 400),
      pagePath: pathname,
      transcript,
      user: {
        id: user.id,
        orgId: user.orgId,
        orgName: user.orgName,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
    return NextResponse.json({
      ...result,
      escalatedTicket: ticket,
      humanSupport: {
        email: HUMAN_SUPPORT_EMAIL,
        responseWindow:
          ticket.priority === "URGENT"
            ? "Under 2 hours · Priority human response"
            : "Same business day · LogisOps support team",
      },
    });
  }

  return NextResponse.json(result);
}
