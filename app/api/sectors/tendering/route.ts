import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  createLoadTenderCascade,
  listLoadTenders,
  respondToLoadTender,
  type TenderCandidate,
  type TenderMode,
} from "@/lib/sectors/tendering";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const shipmentRef = searchParams.get("shipmentRef") ?? undefined;
  const tenders = await listLoadTenders(user.orgId, shipmentRef);
  return NextResponse.json({ ok: true, tenders });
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
    shipmentId?: string | null;
    shipmentRef?: string;
    mode?: TenderMode;
    candidates?: TenderCandidate[];
    timeoutMinutes?: number;
    notes?: string;
  };
  if (!body.shipmentRef?.trim() || !Array.isArray(body.candidates) || body.candidates.length === 0) {
    return NextResponse.json(
      { error: "shipmentRef and at least one carrier candidate are required." },
      { status: 400 },
    );
  }
  const tenders = await createLoadTenderCascade(user.orgId, {
    shipmentId: body.shipmentId ?? null,
    shipmentRef: body.shipmentRef,
    mode: body.mode ?? "WATERFALL",
    candidates: body.candidates,
    timeoutMinutes: body.timeoutMinutes,
    notes: body.notes,
  });
  return NextResponse.json({ ok: true, tenders }, { status: 201 });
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
    tenderId?: string;
    action?: "ACCEPT" | "DECLINE";
    notes?: string;
    timeoutMinutes?: number;
  };
  if (!body.tenderId || (body.action !== "ACCEPT" && body.action !== "DECLINE")) {
    return NextResponse.json(
      { error: "tenderId and action ('ACCEPT' | 'DECLINE') are required." },
      { status: 400 },
    );
  }
  const result = await respondToLoadTender(user.orgId, {
    tenderId: body.tenderId,
    action: body.action,
    notes: body.notes,
    timeoutMinutes: body.timeoutMinutes,
  });
  return NextResponse.json({ ok: true, ...result });
}
