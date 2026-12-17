import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { queryAs } from "@/lib/db";
import { getInvoiceById, recordInvoicePayment, type InvoiceState } from "@/lib/finance/store";
import { canReleasePayablePayout } from "@/lib/guardrails/fap-match";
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
    const existing = await getInvoiceById(user.orgId, id);
    if (!existing) return NextResponse.json({ ok: false, error: "Invoice not found." }, { status: 404 });

    const overrideReason = typeof body.overrideReason === "string" ? body.overrideReason.trim() : "";
    const isReleasingCash =
      existing.direction === "PAYABLE" &&
      (Number(body.amountMinor ?? 0) > 0 || String(body.state ?? "").toUpperCase() === "PAID");

    if (isReleasingCash) {
      let carrierBankLockedUntil: string | null = null;
      let carrierRiskScore = 0;
      if (existing.carrier_id) {
        const cRows = await queryAs<{ bank_change_locked_until: string | null; risk_score: number }>(
          user.orgId,
          `SELECT bank_change_locked_until, risk_score FROM public.carriers WHERE id = $1 LIMIT 1`,
          [existing.carrier_id],
        );
        if (cRows[0]) {
          carrierBankLockedUntil = cRows[0].bank_change_locked_until;
          carrierRiskScore = Number(cRows[0].risk_score ?? 0);
        }
      }
      const canOverride = Boolean(overrideReason && (may(user.role, "APPROVE") || may(user.role, "ADMINISTER")));
      const gate = canReleasePayablePayout({
        direction: existing.direction,
        matchStatus: existing.match_status,
        carrierBankLockedUntil,
        carrierRiskScore,
        hasOverride: canOverride,
      });
      if (!gate.allowed) {
        return NextResponse.json({ ok: false, error: gate.reason, code: "PAYOUT_BLOCKED" }, { status: 409 });
      }
      if (canOverride) {
        await queryAs(
          user.orgId,
          `UPDATE public.invoices SET match_status = 'OVERRIDE_APPROVED', override_reason = $2, approved_for_payout_at = now(), approved_for_payout_by = $3 WHERE id = $1`,
          [id, overrideReason, user.id],
        );
      }
    }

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
