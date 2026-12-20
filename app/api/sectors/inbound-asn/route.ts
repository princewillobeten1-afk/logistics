import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  createInboundAsn,
  listInboundAsns,
  receiveInboundAsn,
  type AsnLineItem,
} from "@/lib/sectors/inbound-rma";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const asns = await listInboundAsns(user.orgId);
  return NextResponse.json({ ok: true, asns });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const body = (await req.json()) as {
    asnNumber?: string;
    warehouseId?: string | null;
    warehouseCode?: string | null;
    customerName?: string | null;
    supplierName?: string;
    expectedArrivalAt?: string | null;
    lines?: AsnLineItem[];
  };
  if (!body.supplierName?.trim() || !Array.isArray(body.lines) || body.lines.length === 0) {
    return NextResponse.json(
      { error: "supplierName and at least one ASN line item are required." },
      { status: 400 },
    );
  }
  const asn = await createInboundAsn(user.orgId, {
    asnNumber: body.asnNumber,
    warehouseId: body.warehouseId ?? null,
    warehouseCode: body.warehouseCode ?? null,
    customerName: body.customerName ?? null,
    supplierName: body.supplierName,
    expectedArrivalAt: body.expectedArrivalAt ?? null,
    lines: body.lines,
  });
  return NextResponse.json({ ok: true, asn }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const body = (await req.json()) as {
    asnId?: string;
    lines?: AsnLineItem[];
    notes?: string;
  };
  if (!body.asnId || !Array.isArray(body.lines)) {
    return NextResponse.json({ error: "asnId and lines are required." }, { status: 400 });
  }
  const result = await receiveInboundAsn(user.orgId, body.asnId, body.lines, body.notes);
  return NextResponse.json({ ok: true, ...result });
}
