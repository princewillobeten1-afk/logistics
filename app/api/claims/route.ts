import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { createClaim, listClaims, type ClaimKind } from "@/lib/claims/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const state = req.nextUrl.searchParams.get("state") || undefined;
  const claims = await listClaims(user.orgId, state);
  return NextResponse.json({ ok: true, claims });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER") && !may(user.role, "APPROVE")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const shipmentRef = String(body.shipmentRef ?? body.shipmentId ?? "").trim();
  if (!shipmentRef) return NextResponse.json({ ok: false, error: "Shipment reference is required." }, { status: 400 });

  try {
    const claim = await createClaim(user.orgId, {
      shipmentIdOrRef: shipmentRef,
      carrierId: typeof body.carrierId === "string" && body.carrierId ? body.carrierId : null,
      kind: String(body.kind ?? "DAMAGE").toUpperCase() as ClaimKind,
      description: typeof body.description === "string" ? body.description : null,
      amountMinor:
        body.amountMinor !== undefined && body.amountMinor !== null && body.amountMinor !== ""
          ? Number(body.amountMinor)
          : null,
      currency: typeof body.currency === "string" ? body.currency : "USD",
    });
    revalidatePath("/claims");
    return NextResponse.json({ ok: true, claim }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to file claim." },
      { status: 400 },
    );
  }
}
