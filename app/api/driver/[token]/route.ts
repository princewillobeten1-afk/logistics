import { NextRequest, NextResponse } from "next/server";
import { getDriverTripByToken, performDriverAction } from "@/lib/driver/tokens";

export const dynamic = "force-dynamic";

const ALLOWED_ACTIONS = new Set([
  "PICKED_UP",
  "IN_TRANSIT",
  "ARRIVED",
  "DELIVERED",
  "FAILED_ATTEMPT",
  "GPS_PING",
]);

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const trip = await getDriverTripByToken(decodeURIComponent(token));
  if (!trip) {
    return NextResponse.json({ ok: false, error: "Invalid or expired driver link." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, trip }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const action = String(body.action ?? "").trim().toUpperCase();
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ ok: false, error: "Unsupported driver action." }, { status: 400 });
  }

  try {
    const result = await performDriverAction(decodeURIComponent(token), {
      action: action as "PICKED_UP" | "IN_TRANSIT" | "ARRIVED" | "DELIVERED" | "FAILED_ATTEMPT" | "GPS_PING",
      latitude: body.latitude !== undefined ? Number(body.latitude) : null,
      longitude: body.longitude !== undefined ? Number(body.longitude) : null,
      notes: typeof body.notes === "string" ? body.notes : null,
      recipientName: typeof body.recipientName === "string" ? body.recipientName : null,
      otp: typeof body.otp === "string" ? body.otp : null,
      pickupOtp: typeof body.pickupOtp === "string" ? body.pickupOtp : null,
      ndrReason: typeof body.ndrReason === "string" ? body.ndrReason : null,
      codCollected: Boolean(body.codCollected),
      photoDataUrl: typeof body.photoDataUrl === "string" ? body.photoDataUrl : null,
      signatureDataUrl: typeof body.signatureDataUrl === "string" ? body.signatureDataUrl : null,
      geofenceOverrideReason:
        typeof body.geofenceOverrideReason === "string" ? body.geofenceOverrideReason : null,
    });
    const updatedTrip = await getDriverTripByToken(decodeURIComponent(token));
    return NextResponse.json({ ...result, trip: updatedTrip });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Action failed.";
    const status = msg.toLowerCase().includes("invalid or expired") ? 404 : 400;
    return NextResponse.json({ ok: false, error: msg }, { status });
  }
}
