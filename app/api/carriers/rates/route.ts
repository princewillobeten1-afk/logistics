import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { createCarrierRate, deleteCarrierRate, listCarrierRates, type RateBasis } from "@/lib/rates/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const carrierId = req.nextUrl.searchParams.get("carrierId") || undefined;
  const rates = await listCarrierRates(user.orgId, carrierId);
  return NextResponse.json({ ok: true, rates });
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

  try {
    const rate = await createCarrierRate(user.orgId, {
      carrierId: String(body.carrierId ?? ""),
      mode: String(body.mode ?? "ROAD"),
      originRegion: typeof body.originRegion === "string" ? body.originRegion : null,
      destinationRegion: typeof body.destinationRegion === "string" ? body.destinationRegion : null,
      basis: String(body.basis ?? "FLAT").toUpperCase() as RateBasis,
      amountMinor: Math.round(Number(body.amountMinor ?? 0)),
      currency: String(body.currency ?? "USD"),
      minChargeMinor: body.minChargeMinor !== undefined && body.minChargeMinor !== "" ? Math.round(Number(body.minChargeMinor)) : null,
      transitHours: body.transitHours !== undefined && body.transitHours !== "" ? Number(body.transitHours) : null,
      validFrom: typeof body.validFrom === "string" ? body.validFrom : null,
      validTo: typeof body.validTo === "string" ? body.validTo : null,
      contracted: Boolean(body.contracted),
    });
    revalidatePath("/carriers");
    return NextResponse.json({ ok: true, rate }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to save rate card." },
      { status: 400 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "id is required." }, { status: 400 });
  await deleteCarrierRate(user.orgId, id);
  revalidatePath("/carriers");
  return NextResponse.json({ ok: true });
}
