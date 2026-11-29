import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import {
  createPlatformSupportTicket,
  HUMAN_SUPPORT_EMAIL,
  type PlatformHelpTurn,
} from "@/lib/platform-help";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { checkTenantRateLimit } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clientRateKey(req: NextRequest, userId?: string | null): string {
  if (userId) return `user:${userId}`;
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return `ip:${fwd || realIp || "anonymous"}`;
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
    "platform-help-escalate",
    clientRateKey(req, user?.id),
    10,
    300_000,
  );
  if (!rate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: `Please wait ${rate.retryAfterSec}s before creating another support ticket.`,
      },
      { status: 429 },
    );
  }

  let body: {
    contactName?: unknown;
    contactEmail?: unknown;
    category?: unknown;
    priority?: unknown;
    summary?: unknown;
    pagePath?: unknown;
    transcript?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const rawEmail =
    typeof body.contactEmail === "string" && body.contactEmail.trim()
      ? body.contactEmail.trim()
      : user?.email ?? "";
  if (!EMAIL_RE.test(rawEmail)) {
    return NextResponse.json(
      { ok: false, error: "Please provide a valid contact email so our team can reach you." },
      { status: 400 },
    );
  }

  const summary =
    typeof body.summary === "string" ? body.summary.trim() : "";
  if (summary.length < 8) {
    return NextResponse.json(
      { ok: false, error: "Please include a short description (at least 8 characters) for our human support team." },
      { status: 400 },
    );
  }

  const transcript: PlatformHelpTurn[] = Array.isArray(body.transcript)
    ? body.transcript
        .slice(-12)
        .filter(
          (item): item is { role?: unknown; text?: unknown; at?: unknown } =>
            Boolean(item && typeof item === "object"),
        )
        .map((item) => ({
          role: item.role === "agent" ? ("agent" as const) : ("user" as const),
          text: typeof item.text === "string" ? item.text.slice(0, 600) : "",
          at: typeof item.at === "string" ? item.at.slice(0, 40) : undefined,
        }))
        .filter((t) => t.text.trim().length > 0)
    : [];

  const ticket = await createPlatformSupportTicket({
    contactName:
      typeof body.contactName === "string" ? body.contactName : user?.name ?? null,
    contactEmail: rawEmail,
    category: typeof body.category === "string" ? body.category : "GENERAL",
    priority: typeof body.priority === "string" ? body.priority : "NORMAL",
    summary,
    pagePath: typeof body.pagePath === "string" ? body.pagePath : "/",
    transcript,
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

  return NextResponse.json({
    ok: true,
    ticket,
    humanSupport: {
      email: HUMAN_SUPPORT_EMAIL,
      responseWindow:
        ticket.priority === "URGENT"
          ? "Under 2 hours · Priority human response"
          : "Same business day · LogisOps support team",
    },
  });
}
