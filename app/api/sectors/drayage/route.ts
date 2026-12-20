import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  listDrayageContainers,
  registerDrayageContainer,
  updateDrayageContainer,
  type DrayageContainerRecord,
  type DrayageStatus,
} from "@/lib/sectors/drayage";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const containers = await listDrayageContainers(user.orgId);
  return NextResponse.json({ ok: true, containers });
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
    shipmentRef?: string | null;
    containerNumber?: string;
    containerSize?: DrayageContainerRecord["container_size"];
    chassisNumber?: string | null;
    chassisPool?: DrayageContainerRecord["chassis_pool"];
    portTerminal?: string;
    steamshipLine?: string | null;
    lastFreeDayAt?: string;
    emptyReturnDepot?: string | null;
    demurrageDailyMinor?: number;
    currency?: string;
  };
  if (!body.containerNumber?.trim() || !body.portTerminal?.trim() || !body.lastFreeDayAt) {
    return NextResponse.json(
      { error: "containerNumber, portTerminal, and lastFreeDayAt are required." },
      { status: 400 },
    );
  }
  const container = await registerDrayageContainer(user.orgId, {
    shipmentId: body.shipmentId ?? null,
    shipmentRef: body.shipmentRef ?? null,
    containerNumber: body.containerNumber,
    containerSize: body.containerSize,
    chassisNumber: body.chassisNumber ?? null,
    chassisPool: body.chassisPool,
    portTerminal: body.portTerminal,
    steamshipLine: body.steamshipLine ?? null,
    lastFreeDayAt: body.lastFreeDayAt,
    emptyReturnDepot: body.emptyReturnDepot ?? null,
    demurrageDailyMinor: body.demurrageDailyMinor,
    currency: body.currency,
  });
  return NextResponse.json({ ok: true, container }, { status: 201 });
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
    containerId?: string;
    status?: DrayageStatus;
    chassisNumber?: string | null;
    transloadStatus?: DrayageContainerRecord["transload_status"];
    emptyReturnDepot?: string | null;
  };
  if (!body.containerId) {
    return NextResponse.json({ error: "containerId is required." }, { status: 400 });
  }
  const container = await updateDrayageContainer(user.orgId, body.containerId, {
    status: body.status,
    chassisNumber: body.chassisNumber,
    transloadStatus: body.transloadStatus,
    emptyReturnDepot: body.emptyReturnDepot,
  });
  return NextResponse.json({ ok: true, container });
}
