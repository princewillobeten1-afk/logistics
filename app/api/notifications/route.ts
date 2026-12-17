import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import {
  listTeamNotificationsForUser,
  markTeamNotificationsRead,
} from "@/lib/dispatch/handover";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }

  const data = await listTeamNotificationsForUser({
    id: user.id,
    orgId: user.orgId,
    role: user.role,
  });
  return NextResponse.json(
    { ok: true, ...data },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Cross-origin request rejected." },
      { status: 403 },
    );
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }

  let body: { ids?: string[]; markAll?: boolean };
  try {
    body = (await req.json()) as { ids?: string[]; markAll?: boolean };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const tamper = detectWorkspaceTampering(req, user.orgId, body as Record<string, unknown>);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }

  await markTeamNotificationsRead(
    { id: user.id, orgId: user.orgId, role: user.role },
    { ids: Array.isArray(body.ids) ? body.ids : undefined, markAll: Boolean(body.markAll) },
  );
  const updated = await listTeamNotificationsForUser({
    id: user.id,
    orgId: user.orgId,
    role: user.role,
  });
  return NextResponse.json({ ok: true, ...updated });
}
