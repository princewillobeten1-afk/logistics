import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  evaluateHosDispatchGuardrail,
  listFleetMaintenanceLogs,
  recordFleetMaintenanceLog,
  type FleetLogType,
  type HosDispatchCheckInput,
} from "@/lib/sectors/fleet-compliance";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { searchParams } = new URL(req.url);
  const unitLabel = searchParams.get("unitLabel") ?? undefined;
  const logs = await listFleetMaintenanceLogs(user.orgId, unitLabel);
  return NextResponse.json({ ok: true, logs });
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
    action?: "LOG" | "HOS_CHECK";
    conveyanceId?: string | null;
    unitLabel?: string;
    logType?: FleetLogType;
    odometerMiles?: number | null;
    defectsFound?: boolean;
    defectNotes?: string | null;
    outOfService?: boolean;
    certifiedBy?: string | null;
    hosInput?: HosDispatchCheckInput;
  };

  if (body.action === "HOS_CHECK" && body.hosInput) {
    const check = evaluateHosDispatchGuardrail(body.hosInput);
    return NextResponse.json({ ok: true, check });
  }

  if (!body.unitLabel?.trim() || !body.logType) {
    return NextResponse.json({ error: "unitLabel and logType are required." }, { status: 400 });
  }
  const log = await recordFleetMaintenanceLog(user.orgId, {
    conveyanceId: body.conveyanceId ?? null,
    unitLabel: body.unitLabel,
    logType: body.logType,
    odometerMiles: body.odometerMiles ?? null,
    defectsFound: body.defectsFound,
    defectNotes: body.defectNotes ?? null,
    outOfService: body.outOfService,
    certifiedBy: body.certifiedBy ?? user.email,
  });
  return NextResponse.json({ ok: true, log }, { status: 201 });
}
