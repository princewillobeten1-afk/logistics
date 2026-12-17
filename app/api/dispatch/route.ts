import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import {
  advanceDispatchTask,
  listDispatchTasksForWorkspace,
} from "@/lib/dispatch/handover";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

const ALLOWED_TRANSITIONS = new Set(["PICKING", "PACKED", "DISPATCHED", "SHORT_STOCK"]);

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }

  const tasks = await listDispatchTasksForWorkspace(user.orgId);
  return NextResponse.json(
    { ok: true, tasks },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Cross-origin request rejected." },
      { status: 403 },
    );
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { ok: false, error: "Dispatcher, Approver, or Admin role required." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const tamper = detectWorkspaceTampering(req, user.orgId, body);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }

  const nextStatus = String(body.nextStatus ?? "").trim().toUpperCase();
  if (!ALLOWED_TRANSITIONS.has(nextStatus)) {
    return NextResponse.json(
      { ok: false, error: "Invalid dispatch status transition requested." },
      { status: 400 },
    );
  }

  const shipmentRef = String(body.shipmentRef ?? "").trim();
  const shipmentId =
    typeof body.shipmentId === "string" && body.shipmentId.trim()
      ? body.shipmentId.trim()
      : undefined;

  if (!shipmentRef && !shipmentId) {
    return NextResponse.json(
      { ok: false, error: "shipmentRef or shipmentId is required." },
      { status: 400 },
    );
  }

  const rawPkg = Number(body.packageCount);
  const rawKg = Number(body.actualWeightKg);

  try {
    const result = await advanceDispatchTask({
      orgId: user.orgId,
      shipmentId,
      shipmentRef: shipmentRef || shipmentId || "",
      nextStatus: nextStatus as "PICKING" | "PACKED" | "DISPATCHED" | "SHORT_STOCK",
      actor: {
        id: user.id,
        email: user.email,
        name: user.name ?? null,
        role: user.role,
      },
      packageCount: Number.isFinite(rawPkg) && rawPkg > 0 ? Math.round(rawPkg) : null,
      actualWeightKg: Number.isFinite(rawKg) && rawKg > 0 ? rawKg : null,
      sealNumber: typeof body.sealNumber === "string" ? body.sealNumber : null,
      trackingRef: typeof body.trackingRef === "string" ? body.trackingRef : null,
      handoverNotes: typeof body.handoverNotes === "string" ? body.handoverNotes : null,
      shortStockReason:
        typeof body.shortStockReason === "string" ? body.shortStockReason : null,
    });

    revalidatePath("/");
    revalidatePath("/warehouses");
    revalidatePath("/shipments");
    revalidatePath(`/shipments/${encodeURIComponent(result.task.shipmentRef)}`);
    revalidatePath("/orders");
    revalidatePath("/planning");
    revalidatePath("/exceptions");

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to update dispatch task.",
      },
      { status: 400 },
    );
  }
}
