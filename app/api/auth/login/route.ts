import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import {
  applyAuthCookiesToResponse,
  LOCAL_ACCT_COOKIE,
  resolveCookieCandidates,
  signIn,
} from "@/lib/auth";
import { resolvePostAuthRedirect } from "@/lib/qa/admin-guard";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import {
  sanitizeAuthRedirectTarget,
  verifySameOriginMutation,
} from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Invalid request origin." },
      { status: 403 },
    );
  }

  let body: { email?: unknown; password?: unknown; next?: unknown; embedded?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid sign-in payload." },
      { status: 400 },
    );
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const nextRaw = typeof body.next === "string" ? body.next : "/";
  const embedded = body.embedded === true;
  const redirectTo = sanitizeAuthRedirectTarget(nextRaw);

  if (!email || !password) {
    return NextResponse.json(
      { ok: false, error: "Enter your email and password." },
      { status: 400 },
    );
  }

  const head = await headers();
  const ip =
    head.get("x-forwarded-for")?.split(",")[0]?.trim() ?? head.get("x-real-ip") ?? "unknown";
  const userAgent = head.get("user-agent");

  const [ipRate, acctRate] = await Promise.all([
    checkDistributedTenantRateLimit(`ip:${ip}`, "auth:login:ip", 25, 15 * 60_000),
    checkDistributedTenantRateLimit(
      `acct:${email.toLowerCase()}`,
      "auth:login:email",
      10,
      15 * 60_000,
    ),
  ]);
  if (!ipRate.allowed || !acctRate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many sign-in attempts. Please wait 15 minutes and try again." },
      { status: 429 },
    );
  }
  const continuityTokens = resolveCookieCandidates(
    req.headers.get("cookie"),
    req.cookies.getAll(LOCAL_ACCT_COOKIE),
    LOCAL_ACCT_COOKIE,
  );

  let result;
  try {
    result = await signIn(email, password, {
      ip,
      userAgent,
      embedded,
      setCookieJar: false,
      continuityToken: continuityTokens,
    });
  } catch (err) {
    console.error("[auth/login] signIn failed", err);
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
    await recordAudit({
      actor: email,
      action: "LOGIN_FAILED",
      orgId: null,
      after: { reason: result.error },
      ip,
      userAgent,
    });
    return NextResponse.json(
      { ok: false, error: result.error },
      { status: 401 },
    );
  }

  await recordAudit({
    actor: result.user.email,
    action: "LOGIN",
    orgId: result.user.orgId,
    entityType: "user",
    entityId: result.user.id,
    ip,
    userAgent,
  });

  const targetRedirect = resolvePostAuthRedirect(result.user, redirectTo);

  const response = NextResponse.json(
    {
      ok: true,
      redirectTo: targetRedirect,
      user: {
        email: result.user.email,
        name: result.user.name,
        orgName: result.user.orgName,
        role: result.user.role,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );

  applyAuthCookiesToResponse(
    response.headers,
    result.cookie,
    result.continuityCookie,
  );

  return response;
}
