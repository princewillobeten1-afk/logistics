import { NextRequest, NextResponse } from "next/server";
import { currentUser, may, type SessionUser } from "@/lib/auth";
import { verifySameOriginRequest } from "@/lib/integrations/security";

export const SANDBOX_SLUG_PREFIX = "sim-sandbox-qa-";
export const DEFAULT_PLATFORM_OWNER_EMAIL = "princewillobeten1@gmail.com";

export interface PlatformAdminCheck {
  allowed: boolean;
  reason: string;
  allowlistConfigured: boolean;
}

function parseExtraAllowlist(): string[] {
  const raw = process.env.PLATFORM_ADMIN_EMAILS?.trim() ?? "";
  if (!raw) return [];
  return raw
    .split(/[,\s;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

/**
 * Returns the deduplicated lowercase list of internal Platform Builder / Owner
 * accounts permitted to access /platform-admin, /qa-centre, and /simulation.
 * Always includes DEFAULT_PLATFORM_OWNER_EMAIL plus any extra addresses in
 * PLATFORM_ADMIN_EMAILS.
 */
export function getPlatformOwnerAllowlist(): string[] {
  const set = new Set<string>([DEFAULT_PLATFORM_OWNER_EMAIL.toLowerCase()]);
  for (const extra of parseExtraAllowlist()) {
    set.add(extra);
  }
  return Array.from(set);
}

/**
 * Evaluates whether a signed-in user is authorized as the Platform Builder / Owner.
 *
 * Strict privilege separation:
 * - Customer workspace ADMIN accounts are scoped strictly to their own tenant and
 *   NEVER qualify as Platform Builders.
 * - Requires both ADMIN role (`may(role, "ADMINISTER")`) AND membership in the
 *   Platform Owner allowlist (defaulting to princewillobeten1@gmail.com plus any
 *   addresses in `PLATFORM_ADMIN_EMAILS`).
 */
export function evaluatePlatformAdminAccess(
  user: Pick<SessionUser, "email" | "role"> | null | undefined,
): PlatformAdminCheck {
  const allowlist = getPlatformOwnerAllowlist();
  if (!user) {
    return {
      allowed: false,
      reason: "Authentication required.",
      allowlistConfigured: allowlist.length > 0,
    };
  }

  const email = (user.email ?? "").trim().toLowerCase();

  if (!may(user.role, "ADMINISTER")) {
    return {
      allowed: false,
      reason:
        "Platform builder administrator privileges (ADMIN) are required to access internal platform consoles.",
      allowlistConfigured: true,
    };
  }

  if (!allowlist.includes(email)) {
    return {
      allowed: false,
      reason: `Customer workspace account ${user.email} is not an authorized Platform Builder. Internal QA, Simulation Lab, and Platform Telemetry tools are restricted to the platform owner.`,
      allowlistConfigured: true,
    };
  }

  return {
    allowed: true,
    reason: `Authorized as Platform Builder (${email}).`,
    allowlistConfigured: true,
  };
}

export function isPlatformAdminUser(
  user: Pick<SessionUser, "email" | "role"> | null | undefined,
): boolean {
  return evaluatePlatformAdminAccess(user).allowed;
}

/**
 * Routes Platform Builder accounts straight to /platform-admin upon sign-in or
 * sign-up unless an explicit deep-link target (?next=/...) was requested.
 */
export function resolvePostAuthRedirect(
  user: Pick<SessionUser, "email" | "role"> | null | undefined,
  requestedRedirectTo?: string | null,
): string {
  const cleanTarget = requestedRedirectTo?.trim() || "/";
  if (cleanTarget === "/" && isPlatformAdminUser(user)) {
    return "/platform-admin";
  }
  return cleanTarget;
}

/**
 * Hard server-side guard for every /api/qa/*, /api/simulation/*, and /api/platform-admin/* endpoint.
 * Enforces session authentication, ADMIN role, platform owner allowlist, and same-origin
 * CSRF validation on state-mutating requests.
 */
export async function requireQaApiAdmin(
  req: NextRequest,
  options: { requireSameOrigin?: boolean } = {},
): Promise<
  | { ok: true; user: SessionUser; origin: string | null }
  | { ok: false; response: NextResponse }
> {
  const user = await currentUser();
  const check = evaluatePlatformAdminAccess(user);

  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Authentication required." },
        { status: 401 },
      ),
    };
  }

  if (!check.allowed) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: check.reason },
        { status: 403 },
      ),
    };
  }

  const method = req.method.toUpperCase();
  const shouldCheckOrigin =
    options.requireSameOrigin ?? !["GET", "HEAD", "OPTIONS"].includes(method);
  if (shouldCheckOrigin) {
    const sameOriginOk = verifySameOriginRequest(req.headers);
    if (!sameOriginOk) {
      return {
        ok: false,
        response: NextResponse.json(
          { ok: false, error: "Cross-origin mutation rejected." },
          { status: 403 },
        ),
      };
    }
  }

  return {
    ok: true,
    user,
    origin: req.headers.get("origin") ?? req.headers.get("host"),
  };
}

export const requirePlatformOwnerApi = requireQaApiAdmin;

/**
 * Hard safety boundary ensuring QA simulation engines NEVER mutate a production workspace.
 */
export function assertSandboxSlug(slug: string, operation = "simulation"): void {
  if (!slug || !slug.startsWith(SANDBOX_SLUG_PREFIX)) {
    throw new Error(
      `Production isolation guard blocked ${operation}: target workspace slug "${slug}" is not an isolated QA simulation sandbox (${SANDBOX_SLUG_PREFIX}*).`,
    );
  }
}
