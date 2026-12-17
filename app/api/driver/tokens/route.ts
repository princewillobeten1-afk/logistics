import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { createDriverTripToken, listDriverTripTokens, revokeDriverTripToken } from "@/lib/driver/tokens";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const shipmentId = req.nextUrl.searchParams.get("shipmentId")?.trim();
  if (!shipmentId) return NextResponse.json({ ok: false, error: "shipmentId is required." }, { status: 400 });
  const tokens = await listDriverTripTokens(user.orgId, shipmentId);
  return NextResponse.json({ ok: true, tokens });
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

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const shipmentId = String(body.shipmentId ?? "").trim();
  if (!shipmentId) return NextResponse.json({ ok: false, error: "shipmentId is required." }, { status: 400 });

  const result = await createDriverTripToken(user.orgId, {
    shipmentId,
    driverName: typeof body.driverName === "string" ? body.driverName : null,
    driverPhone: typeof body.driverPhone === "string" ? body.driverPhone : null,
    vehicleLabel: typeof body.vehicleLabel === "string" ? body.vehicleLabel : null,
    expiresInHours: body.expiresInHours !== undefined ? Number(body.expiresInHours) : 168,
    requireOtp: Boolean(body.requireOtp),
    requirePickupOtp: Boolean(body.requirePickupOtp),
    createdBy: user.id,
  });

  const origin = req.nextUrl.origin;
  const url = `${origin}/driver/${encodeURIComponent(result.rawToken)}`;
  return NextResponse.json({ ok: true, url, otp: result.otp, pickupOtp: result.pickupOtp, token: result.record }, { status: 201 });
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
  await revokeDriverTripToken(user.orgId, id);
  return NextResponse.json({ ok: true });
}
