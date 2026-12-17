import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { updateClaim, type ClaimState } from "@/lib/claims/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function PATCH(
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

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const { id } = await params;
  try {
    const claim = await updateClaim(user.orgId, id, {
      state: typeof body.state === "string" ? (body.state.toUpperCase() as ClaimState) : undefined,
      settledMinor:
        body.settledMinor !== undefined && body.settledMinor !== null && body.settledMinor !== ""
          ? Number(body.settledMinor)
          : undefined,
      resolutionNotes: typeof body.resolutionNotes === "string" ? body.resolutionNotes : undefined,
    });
    revalidatePath("/claims");
    return NextResponse.json({ ok: true, claim });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to update claim." },
      { status: 400 },
    );
  }
}
