import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { acceptBackhaulMatch, findBackhaulOpportunitiesForOrg } from "@/lib/guardrails/backhaul";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const opportunities = await findBackhaulOpportunitiesForOrg(user.orgId);
  return NextResponse.json({ ok: true, opportunities });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  await acceptBackhaulMatch(user.orgId, {
    inboundId: String(body.inboundId ?? ""),
    outboundId: String(body.outboundId ?? ""),
    deadheadKm: Number(body.deadheadKm ?? 0),
    savedEmptyKm: Number(body.savedEmptyKm ?? 0),
  });
  return NextResponse.json({ ok: true }, { status: 201 });
}
