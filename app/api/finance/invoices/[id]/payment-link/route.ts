import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { generateArInvoicePaymentLink } from "@/lib/external/payment-links";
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
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const provider = String(body.provider ?? "PAYSTACK").toUpperCase() === "STRIPE" ? "STRIPE" : "PAYSTACK";
  const customerEmail = String(body.customerEmail ?? user.email).trim() || user.email;
  const baseUrl = (process.env.APP_URL?.trim() || req.nextUrl.origin).replace(/\/+$/, "");

  try {
    const out = await generateArInvoicePaymentLink(user.orgId, {
      invoiceId: id,
      provider,
      customerEmail,
      baseUrl,
    });
    revalidatePath("/finance");
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to generate payment link." },
      { status: 400 },
    );
  }
}
