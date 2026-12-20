import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  createMultiStopRoute,
  listDeliveryRoutes,
  updateRouteStopStatus,
  type DeliveryRouteStopInput,
  type DeliveryRouteStopRecord,
} from "@/lib/sectors/last-mile-routes";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const routes = await listDeliveryRoutes(user.orgId);
  return NextResponse.json({ ok: true, routes });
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
    routeCode?: string;
    driverName?: string;
    driverPhone?: string | null;
    vehicleLabel?: string | null;
    plannedDate?: string;
    stops?: DeliveryRouteStopInput[];
  };
  if (!body.driverName?.trim() || !Array.isArray(body.stops) || body.stops.length === 0) {
    return NextResponse.json(
      { error: "driverName and at least one stop are required." },
      { status: 400 },
    );
  }
  const result = await createMultiStopRoute(user.orgId, {
    routeCode: body.routeCode,
    driverName: body.driverName,
    driverPhone: body.driverPhone ?? null,
    vehicleLabel: body.vehicleLabel ?? null,
    plannedDate: body.plannedDate,
    stops: body.stops,
  });
  return NextResponse.json({ ok: true, ...result }, { status: 201 });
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
    stopId?: string;
    status?: DeliveryRouteStopRecord["status"];
    podNotes?: string;
  };
  if (!body.stopId || !body.status) {
    return NextResponse.json({ error: "stopId and status are required." }, { status: 400 });
  }
  const stop = await updateRouteStopStatus(user.orgId, body.stopId, body.status, body.podNotes);
  return NextResponse.json({ ok: true, stop });
}
