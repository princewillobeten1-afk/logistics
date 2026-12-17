import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { runThreeWayMatchForInvoice } from "@/lib/guardrails/fap-match";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER") && !may(user.role, "APPROVE")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }
  const { id } = await params;
  try {
    const result = await runThreeWayMatchForInvoice(user.orgId, id);
    revalidatePath("/finance");
    return NextResponse.json({ ok: true, audit: result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Audit failed." },
      { status: 400 },
    );
  }
}
