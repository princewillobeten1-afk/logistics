import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { getInvoiceById, recordInvoicePayment, type InvoiceState } from "@/lib/finance/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const { id } = await params;
  const invoice = await getInvoiceById(user.orgId, id);
  if (!invoice) return NextResponse.json({ ok: false, error: "Invoice not found." }, { status: 404 });
  return NextResponse.json({ ok: true, invoice });
}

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
    const invoice = await recordInvoicePayment(user.orgId, id, {
      amountMinor: Number(body.amountMinor ?? 0),
      paymentMethod: typeof body.paymentMethod === "string" ? body.paymentMethod : undefined,
      paymentReference: typeof body.paymentReference === "string" ? body.paymentReference : undefined,
      stateOverride: typeof body.state === "string" ? (body.state.toUpperCase() as InvoiceState) : undefined,
    });
    revalidatePath("/finance");
    return NextResponse.json({ ok: true, invoice });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to update invoice." },
      { status: 400 },
    );
  }
}
