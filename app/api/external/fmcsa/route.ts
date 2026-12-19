import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { verifyCarrierViaFmcsa } from "@/lib/external/fmcsa";
import { updateCarrierCompliance } from "@/lib/guardrails/fraud";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER") && !may(user.role, "APPROVE")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const dotNumber = String(body.dotNumber ?? "").trim();
  const carrierId = typeof body.carrierId === "string" ? body.carrierId.trim() : "";

  try {
    const result = await verifyCarrierViaFmcsa(user.orgId, dotNumber);
    if (carrierId) {
      await updateCarrierCompliance(user.orgId, carrierId, {
        dotNumber: result.dotNumber,
        authorityType: result.authorityType,
        authorityStatus: result.authorityStatus,
      });
      revalidatePath("/carriers");
    }
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "FMCSA verification failed." },
      { status: 400 },
    );
  }
}
