import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import {
  continuityCookieOptions,
  formatSetCookieHeader,
  isHttpsRequest,
  LOCAL_ACCT_COOKIE,
  resetPassword,
} from "@/lib/auth";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import { verifySameOriginMutation } from "@/lib/request-origin";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Invalid request origin." },
      { status: 403 },
    );
  }

  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";
  const rate = await checkDistributedTenantRateLimit(`ip:${ip}`, "auth:reset", 10, 15 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many password reset attempts. Please try again shortly." },
      { status: 429 },
    );
  }

  let body: { token?: unknown; password?: unknown; confirm?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid password reset payload." },
      { status: 400 },
    );
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const confirm = typeof body.confirm === "string" ? body.confirm : "";

  if (!token) {
    return NextResponse.json(
      { ok: false, error: "This reset link is invalid." },
      { status: 400 },
    );
  }

  if (password !== confirm) {
    return NextResponse.json(
      { ok: false, error: "Passwords do not match." },
      { status: 400 },
    );
  }

  let result;
  try {
    result = await resetPassword(token, password);
  } catch (err) {
    console.error("[auth/reset-password] failed", err);
    return NextResponse.json(
      {
        ok: false,
        error:
          "The system database is temporarily unreachable. Verify that the service is running and try again.",
      },
      { status: 503 },
    );
  }

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 400 },
    );
  }

  await recordAudit({
    actor: result.email,
    action: "PASSWORD_RESET",
    orgId: result.orgId,
    entityType: "user",
  });

  const response = NextResponse.json(
    {
      ok: true,
      redirectTo: "/login?reset=1",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
  const isHttps = isHttpsRequest(req.headers);
  response.headers.append(
    "Set-Cookie",
    formatSetCookieHeader(LOCAL_ACCT_COOKIE, "", {
      ...continuityCookieOptions(isHttps, false),
      expires: new Date(0),
      maxAge: 0,
    }),
  );
  if (isHttps) {
    response.headers.append(
      "Set-Cookie",
      formatSetCookieHeader(LOCAL_ACCT_COOKIE, "", {
        ...continuityCookieOptions(true, true),
        expires: new Date(0),
        maxAge: 0,
      }),
    );
  }
  return response;
}
