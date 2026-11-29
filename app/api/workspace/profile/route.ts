import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { recordAudit } from "@/lib/audit";
import { currentUser } from "@/lib/auth";
import { getWorkspaceConfiguration } from "@/lib/business-config/store";
import { identityQuery, runWithOrgScope } from "@/lib/db";
import { listCustomers } from "@/lib/queries";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { assertVerifiedOrgId, detectWorkspaceTampering } from "@/lib/tenant-guard";
import { listThirdPartyClients } from "@/lib/verticals/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) {
    return NextResponse.json({ error: tamper }, { status: 403 });
  }

  const orgId = assertVerifiedOrgId(user.orgId, "GET /api/workspace/profile");

  const [userRows, businessConfig, customers, thirdPartyClients] = await Promise.all([
    identityQuery<{
      id: string;
      org_id: string;
      email: string;
      name: string | null;
      role: string;
      active: boolean;
      departments: string[] | null;
      branch_codes: string[] | null;
      last_login_at: Date | string | null;
      created_at: Date | string;
    }>(
      `SELECT id, org_id, email, name, role, active, departments, branch_codes,
              last_login_at, created_at
         FROM users
        WHERE id = $1 AND org_id = $2`,
      [user.id, orgId],
    ),
    getWorkspaceConfiguration(orgId),
    runWithOrgScope(orgId, () => listCustomers()),
    listThirdPartyClients(orgId),
  ]);

  const record = userRows[0];

  return NextResponse.json({
    ok: true,
    profile: {
      id: user.id,
      email: user.email,
      name: record?.name ?? user.name ?? "",
      role: user.role,
      orgId,
      orgName: user.orgName,
      departments: user.departments,
      branchCodes: user.branchCodes,
      createdAt: record?.created_at ? new Date(record.created_at).toISOString() : null,
      lastLoginAt: record?.last_login_at ? new Date(record.last_login_at).toISOString() : null,
    },
    businessConfig,
    customers,
    thirdPartyClients,
  });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { error: "Cross-origin request rejected." },
      { status: 403 },
    );
  }

  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) {
    return NextResponse.json({ error: tamper }, { status: 403 });
  }

  const orgId = assertVerifiedOrgId(user.orgId, "PATCH /api/workspace/profile");
  const nextName =
    typeof body.name === "string" ? body.name.trim().slice(0, 120) : undefined;
  const nextOrgName =
    typeof body.orgName === "string" ? body.orgName.trim().slice(0, 140) : undefined;

  if (nextName !== undefined && nextName.length < 2) {
    return NextResponse.json(
      { error: "Display name must be at least 2 characters." },
      { status: 400 },
    );
  }

  if (nextOrgName !== undefined) {
    if (user.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Only workspace administrators can rename the company workspace." },
        { status: 403 },
      );
    }
    if (nextOrgName.length < 2) {
      return NextResponse.json(
        { error: "Company name must be at least 2 characters." },
        { status: 400 },
      );
    }
  }

  if (nextName === undefined && nextOrgName === undefined) {
    return NextResponse.json(
      { error: "Provide a name or company name to update." },
      { status: 400 },
    );
  }

  let updatedName = user.name ?? "";
  let updatedOrgName = user.orgName;

  if (nextName !== undefined) {
    await identityQuery(
      `UPDATE users SET name = $1
        WHERE id = $2 AND org_id = $3`,
      [nextName, user.id, orgId],
    );
    updatedName = nextName;
  }

  if (nextOrgName !== undefined && user.role === "ADMIN") {
    await identityQuery(
      `UPDATE organisations SET name = $1
        WHERE id = $2`,
      [nextOrgName, orgId],
    );
    updatedOrgName = nextOrgName;
  }

  await recordAudit({
    actor: user.email,
    actorType: "USER",
    action: "PROFILE_UPDATED",
    orgId,
    entityType: `user:${user.email}`,
    before: {
      name: user.name,
      orgName: user.orgName,
    },
    after: {
      name: updatedName,
      orgName: updatedOrgName,
    },
  });

  revalidatePath("/profile");
  revalidatePath("/");
  revalidatePath("/settings");

  return NextResponse.json({
    ok: true,
    profile: {
      name: updatedName,
      orgName: updatedOrgName,
    },
  });
}
