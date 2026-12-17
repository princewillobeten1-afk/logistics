import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import { listCodShipments, updateShipmentCod } from "@/lib/finance/store";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) return NextResponse.json({ ok: false, error: tamper }, { status: 403 });

  const cod = await listCodShipments(user.orgId);
  return NextResponse.json({ ok: true, cod });
}

export async function PATCH(req: NextRequest) {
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

  const shipmentId = String(body.shipmentId ?? "").trim();
  if (!shipmentId) return NextResponse.json({ ok: false, error: "shipmentId is required." }, { status: 400 });

  await updateShipmentCod(user.orgId, shipmentId, {
    codAmountMinor: body.codAmountMinor !== undefined ? Number(body.codAmountMinor) : undefined,
    codCurrency: typeof body.codCurrency === "string" ? body.codCurrency : undefined,
    codStatus: typeof body.codStatus === "string" ? body.codStatus : undefined,
  });
  revalidatePath("/finance");
  return NextResponse.json({ ok: true });
}
