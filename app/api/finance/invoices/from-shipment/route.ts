import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { createInvoiceFromShipment } from "@/lib/finance/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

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

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }
  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const shipmentRef = String(body.shipmentRef ?? body.shipmentId ?? "").trim();
  if (!shipmentRef) {
    return NextResponse.json({ ok: false, error: "shipmentRef is required." }, { status: 400 });
  }

  try {
    const invoice = await createInvoiceFromShipment(user.orgId, shipmentRef, {
      direction: body.direction === "PAYABLE" ? "PAYABLE" : "RECEIVABLE",
      taxPct: body.taxPct !== undefined ? Number(body.taxPct) : 0,
      markupPct: body.markupPct !== undefined ? Number(body.markupPct) : 0,
      currency: typeof body.currency === "string" && body.currency.trim() ? body.currency.trim() : undefined,
    });
    revalidatePath("/finance");
    return NextResponse.json({ ok: true, invoice }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to generate invoice." },
      { status: 400 },
    );
  }
}
