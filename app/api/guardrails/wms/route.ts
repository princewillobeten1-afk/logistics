import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import {
  createPickWave,
  listPickWaves,
  listWarehouseBins,
  upsertWarehouseBin,
} from "@/lib/guardrails/wms-picking";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });
  const warehouseId = req.nextUrl.searchParams.get("warehouseId") || undefined;
  const [bins, waves] = await Promise.all([
    listWarehouseBins(user.orgId, warehouseId),
    listPickWaves(user.orgId),
  ]);
  return NextResponse.json({ ok: true, bins, waves });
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
  const mode = String(body.mode ?? "bin");
  try {
    if (mode === "wave") {
      const wave = await createPickWave(user.orgId, {
        warehouseId: String(body.warehouseId ?? ""),
        shipmentRefs: Array.isArray(body.shipmentRefs) ? body.shipmentRefs.map(String) : [],
        binIds: Array.isArray(body.binIds) ? body.binIds.map(String) : [],
        assignedTo: typeof body.assignedTo === "string" ? body.assignedTo : null,
      });
      revalidatePath("/warehouses");
      return NextResponse.json({ ok: true, wave }, { status: 201 });
    }
    const bin = await upsertWarehouseBin(user.orgId, {
      warehouseId: String(body.warehouseId ?? ""),
      code: typeof body.code === "string" ? body.code : undefined,
      zone: String(body.zone ?? "A"),
      aisle: Number(body.aisle ?? 1),
      rack: Number(body.rack ?? 1),
      level: Number(body.level ?? 1),
      velocityClass: (String(body.velocityClass ?? "B").toUpperCase() as "A" | "B" | "C"),
      sku: typeof body.sku === "string" ? body.sku : null,
      qtyOnHand: Number(body.qtyOnHand ?? 0),
    });
    revalidatePath("/warehouses");
    return NextResponse.json({ ok: true, bin }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "WMS operation failed." },
      { status: 400 },
    );
  }
}
