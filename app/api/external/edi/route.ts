import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import {
  generateEdiX12,
  listEdiTransactions,
  parseEdiX12,
  recordEdiTransaction,
  type EdiTransactionSet,
} from "@/lib/external/edi-x12";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const transactions = await listEdiTransactions(user.orgId);
  return NextResponse.json({ ok: true, transactions });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ ok: false, error: "Insufficient permissions." }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const mode = String(body.mode ?? "generate").toLowerCase();

  try {
    if (mode === "parse") {
      const rawX12 = String(body.rawX12 ?? "");
      const parsed = parseEdiX12(rawX12);
      const record = await recordEdiTransaction(user.orgId, {
        direction: "INBOUND",
        transactionSet: parsed.transactionSet,
        controlNumber: parsed.controlNumber,
        partnerId: parsed.senderId,
        shipmentRef: parsed.shipmentRef,
        rawX12,
        parsedJson: parsed as unknown as Record<string, unknown>,
      });
      return NextResponse.json({ ok: true, parsed, record }, { status: 201 });
    }

    const ts = String(body.transactionSet ?? "204") as EdiTransactionSet;
    const shipmentRef = String(body.shipmentRef ?? "LG-DEMO").trim();
    const { rawX12, controlNumber } = generateEdiX12({
      transactionSet: ts,
      shipmentRef,
      originCity: typeof body.originCity === "string" ? body.originCity : "Lagos",
      destinationCity: typeof body.destinationCity === "string" ? body.destinationCity : "Abuja",
      weightKg: Number(body.weightKg ?? 100),
      quantity: Number(body.quantity ?? 1),
      amountMinor: Number(body.amountMinor ?? 100_000),
      statusCode: typeof body.statusCode === "string" ? body.statusCode : "X6",
    });
    const record = await recordEdiTransaction(user.orgId, {
      direction: "OUTBOUND",
      transactionSet: ts,
      controlNumber,
      partnerId: typeof body.partnerId === "string" ? body.partnerId : "PARTNER",
      shipmentRef,
      rawX12,
      parsedJson: { shipmentRef, transactionSet: ts, controlNumber },
    });
    return NextResponse.json({ ok: true, rawX12, controlNumber, record }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "EDI processing failed." },
      { status: 400 },
    );
  }
}
