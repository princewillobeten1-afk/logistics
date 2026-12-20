import { NextRequest, NextResponse } from "next/server";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import { getPublicTrackingByReference } from "@/lib/driver/tokens";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ reference: string }> },
) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";
  const rate = await checkDistributedTenantRateLimit(`ip:${ip}`, "public:track", 60, 60_000);
  if (!rate.allowed) {
    return NextResponse.json({ ok: false, error: "Too many tracking requests." }, { status: 429 });
  }
  const { reference } = await params;
  const tracking = await getPublicTrackingByReference(decodeURIComponent(reference));
  if (!tracking) {
    return NextResponse.json({ ok: false, error: "Shipment not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, tracking }, { headers: { "Cache-Control": "no-store" } });
}
