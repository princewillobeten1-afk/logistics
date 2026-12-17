import { NextRequest, NextResponse } from "next/server";
import { getPublicTrackingByReference } from "@/lib/driver/tokens";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ reference: string }> },
) {
  const { reference } = await params;
  const tracking = await getPublicTrackingByReference(decodeURIComponent(reference));
  if (!tracking) {
    return NextResponse.json({ ok: false, error: "Shipment not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, tracking }, { headers: { "Cache-Control": "no-store" } });
}
