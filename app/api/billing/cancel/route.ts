import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { cancelWorkspaceSubscription } from "@/lib/billing/store";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Workspace Admin role required to cancel subscription." }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const reason = typeof body.reason === "string" ? body.reason.trim() : null;

  try {
    const out = await cancelWorkspaceSubscription(user.orgId, { reason });
    revalidatePath("/billing");
    return NextResponse.json({ ok: true, subscription: out.subscription, note: out.note });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to cancel subscription." },
      { status: 400 },
    );
  }
}
