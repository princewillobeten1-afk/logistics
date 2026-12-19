import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { syncEldVehicleLocations } from "@/lib/external/eld";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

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
  const provider = String(body.provider ?? "SAMSARA").toUpperCase() === "MOTIVE" ? "MOTIVE" : "SAMSARA";
  try {
    const out = await syncEldVehicleLocations(user.orgId, provider);
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "ELD sync failed." },
      { status: 400 },
    );
  }
}
