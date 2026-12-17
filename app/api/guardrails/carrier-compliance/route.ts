import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { listCarrierCompliance, updateCarrierCompliance } from "@/lib/guardrails/fraud";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const carriers = await listCarrierCompliance(user.orgId);
  return NextResponse.json({ ok: true, carriers });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "ADMINISTER") && !may(user.role, "APPROVE") && !may(user.role, "EDIT_SHIPMENT")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const carrierId = String(body.carrierId ?? "").trim();
  if (!carrierId) return NextResponse.json({ ok: false, error: "carrierId is required." }, { status: 400 });

  try {
    const result = await updateCarrierCompliance(user.orgId, carrierId, {
      mcNumber: body.mcNumber !== undefined ? String(body.mcNumber) : undefined,
      dotNumber: body.dotNumber !== undefined ? String(body.dotNumber) : undefined,
      authorityType: typeof body.authorityType === "string" ? body.authorityType.toUpperCase() : undefined,
      authorityStatus: typeof body.authorityStatus === "string" ? body.authorityStatus.toUpperCase() : undefined,
      coiExpiresAt: body.coiExpiresAt !== undefined ? (body.coiExpiresAt ? String(body.coiExpiresAt) : null) : undefined,
      verifiedEmailDomain: body.verifiedEmailDomain !== undefined ? String(body.verifiedEmailDomain) : undefined,
      bankAccountLast4: body.bankAccountLast4 !== undefined ? String(body.bankAccountLast4) : undefined,
      contactEmail: typeof body.contactEmail === "string" ? body.contactEmail : undefined,
    });
    revalidatePath("/carriers");
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to update compliance." },
      { status: 400 },
    );
  }
}
