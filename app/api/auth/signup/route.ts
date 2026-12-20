import { headers } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { applyAuthCookiesToResponse, signUp } from "@/lib/auth";
import { saveWorkspaceConfiguration } from "@/lib/business-config/store";
import {
  LOGISTICS_SECTORS,
  SECTOR_CATALOG,
  type LogisticsSector,
} from "@/lib/business-config/types";
import { resolvePostAuthRedirect } from "@/lib/qa/admin-guard";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Invalid request origin." },
      { status: 403 },
    );
  }

  let body: {
    companyName?: unknown;
    primarySector?: unknown;
    secondarySectors?: unknown;
    name?: unknown;
    email?: unknown;
    password?: unknown;
    confirm?: unknown;
    embedded?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid workspace creation payload." },
      { status: 400 },
    );
  }

  const companyName =
    typeof body.companyName === "string" ? body.companyName : "";
  const validSectorSet = new Set<string>(LOGISTICS_SECTORS);
  const rawPrimary =
    typeof body.primarySector === "string" ? body.primarySector.trim().toUpperCase() : "";
  const primarySector: LogisticsSector = validSectorSet.has(rawPrimary)
    ? (rawPrimary as LogisticsSector)
    : "FREIGHT_BROKERAGE_3PL";
  const secondarySectors: LogisticsSector[] = Array.isArray(body.secondarySectors)
    ? Array.from(
        new Set(
          body.secondarySectors
            .map((s) => (typeof s === "string" ? s.trim().toUpperCase() : ""))
            .filter((s) => validSectorSet.has(s) && s !== primarySector),
        ),
      ).slice(0, 2) as LogisticsSector[]
    : [];
  const name = typeof body.name === "string" ? body.name : "";
  const email = typeof body.email === "string" ? body.email : "";
  const password = typeof body.password === "string" ? body.password : "";
  const confirm = typeof body.confirm === "string" ? body.confirm : "";
  const embedded = body.embedded === true;

  if (password !== confirm) {
    return NextResponse.json(
      { ok: false, error: "Passwords do not match." },
      { status: 400 },
    );
  }

  const head = await headers();
  const ip =
    head.get("x-forwarded-for")?.split(",")[0]?.trim() ?? head.get("x-real-ip") ?? "unknown";
  const userAgent = head.get("user-agent");

  const rate = await checkDistributedTenantRateLimit(`ip:${ip}`, "auth:signup", 6, 60 * 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many workspace signup attempts from this network. Please try again later." },
      { status: 429 },
    );
  }

  let result;
  try {
    result = await signUp(
      { companyName, name, email, password },
      { ip, userAgent, embedded, setCookieJar: false },
    );
  } catch (err) {
    console.error("[auth/signup] signUp failed", err);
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

  // Persist the newly created workspace's chosen Primary + Secondary Logistics Sector(s)
  // so its sidebar, terminology, and AI agent playbooks are tailored from the first screen.
  try {
    await saveWorkspaceConfiguration(
      result.user.orgId,
      result.user.email,
      {
        profile: {
          primarySector,
          secondarySectors,
          businessModel: SECTOR_CATALOG[primarySector].defaultArchetype,
        },
        approve: true,
        note: `Initial sector selected during signup: ${SECTOR_CATALOG[primarySector].label}.`,
      },
    );
  } catch (cfgErr) {
    console.warn("[auth/signup] failed to persist initial sector profile:", cfgErr);
  }

  await recordAudit({
    actor: result.user.email,
    action: "USER_CREATED",
    orgId: result.user.orgId,
    actorType: "USER",
    entityType: "user",
    entityId: result.user.id,
    after: {
      email: result.user.email,
      role: result.user.role,
      self_service: true,
    },
    ip,
    userAgent,
  });

  const response = NextResponse.json(
    {
      ok: true,
      redirectTo: resolvePostAuthRedirect(result.user, "/"),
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
