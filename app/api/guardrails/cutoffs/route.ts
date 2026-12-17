import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import {
  completeShipmentCutoff,
  createShipmentCutoff,
  listShipmentCutoffs,
  type CutoffKind,
} from "@/lib/guardrails/cutoffs";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const shipmentId = req.nextUrl.searchParams.get("shipmentId")?.trim();
  if (!shipmentId) return NextResponse.json({ ok: false, error: "shipmentId is required." }, { status: 400 });
  const cutoffs = await listShipmentCutoffs(user.orgId, shipmentId);
  return NextResponse.json({ ok: true, cutoffs });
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
  const shipmentId = String(body.shipmentId ?? "").trim();
  const dueAt = String(body.dueAt ?? "").trim();
  if (!shipmentId || !dueAt) {
    return NextResponse.json({ ok: false, error: "shipmentId and dueAt are required." }, { status: 400 });
  }
  const cutoff = await createShipmentCutoff(user.orgId, {
    shipmentId,
    kind: String(body.kind ?? "DOC_CUTOFF").toUpperCase() as CutoffKind,
    dueAt,
    label: typeof body.label === "string" ? body.label : null,
    notes: typeof body.notes === "string" ? body.notes : null,
  });
  return NextResponse.json({ ok: true, cutoff }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const id = String(body.id ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "id is required." }, { status: 400 });
  await completeShipmentCutoff(user.orgId, id, user.id);
  return NextResponse.json({ ok: true });
}
