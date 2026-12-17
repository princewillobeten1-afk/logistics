import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import {
  createInvoice,
  listCodShipments,
  listInvoices,
  summarizeFinance,
  type InvoiceDirection,
} from "@/lib/finance/store";
import { runThreeWayMatchForInvoice } from "@/lib/guardrails/fap-match";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const dir = req.nextUrl.searchParams.get("direction")?.toUpperCase();
  const direction: InvoiceDirection | undefined = dir === "PAYABLE" || dir === "RECEIVABLE" ? dir : undefined;
  const state = req.nextUrl.searchParams.get("state") || undefined;

  const [invoices, cod] = await Promise.all([
    listInvoices(user.orgId, { direction, state }),
    listCodShipments(user.orgId),
  ]);
  return NextResponse.json({ ok: true, invoices, cod, summary: summarizeFinance(invoices, cod) });
}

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

  const direction: InvoiceDirection = body.direction === "PAYABLE" ? "PAYABLE" : "RECEIVABLE";
  const currency = String(body.currency ?? "USD").trim().toUpperCase();
  const amountMinor = Math.round(Number(body.amountMinor ?? 0));
  const taxMinor = Math.round(Number(body.taxMinor ?? 0));
  const expectedMinor =
    body.expectedMinor !== undefined && body.expectedMinor !== null && body.expectedMinor !== ""
      ? Math.round(Number(body.expectedMinor))
      : null;

  try {
    const invoice = await createInvoice(user.orgId, {
      direction,
      shipmentId: typeof body.shipmentId === "string" ? body.shipmentId : null,
      customerId: typeof body.customerId === "string" ? body.customerId : null,
      carrierId: typeof body.carrierId === "string" ? body.carrierId : null,
      number: typeof body.number === "string" ? body.number : null,
      currency,
      amountMinor,
      taxMinor,
      expectedMinor,
      dueDays: body.dueDays !== undefined ? Number(body.dueDays) : 14,
      notes: typeof body.notes === "string" ? body.notes : null,
      lines: Array.isArray(body.lines)
        ? body.lines.map((l) => {
            const item = (l ?? {}) as Record<string, unknown>;
            return {
              description: String(item.description ?? "Freight service"),
              category: String(item.category ?? "FREIGHT") as "FREIGHT",
              quantity: Number(item.quantity ?? 1),
              unitMinor: Math.round(Number(item.unitMinor ?? 0)),
            };
          })
        : undefined,
    });
    if (direction === "PAYABLE") {
      const audit = await runThreeWayMatchForInvoice(user.orgId, invoice.id).catch(() => null);
      if (audit) {
        invoice.match_status = audit.matchStatus;
        invoice.payout_hold_reason = audit.holdReason;
      }
    }
    revalidatePath("/finance");
    return NextResponse.json({ ok: true, invoice }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to create invoice." },
      { status: 400 },
    );
  }
}
