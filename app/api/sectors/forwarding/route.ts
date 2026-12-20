import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  assignShipmentForwardingNumbers,
  createCrossDockManifest,
  listCrossDockManifests,
} from "@/lib/sectors/forwarding-consolidation";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const manifests = await listCrossDockManifests(user.orgId);
  return NextResponse.json({ ok: true, manifests });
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
    manifestNumber?: string;
    terminalCode?: string;
    inboundTrailer?: string;
    outboundTrailer?: string | null;
    dockDoor?: string | null;
    proNumbers?: string[];
    totalPallets?: number;
    totalWeightKg?: number;
  };
  if (!body.terminalCode?.trim() || !body.inboundTrailer?.trim() || !Array.isArray(body.proNumbers)) {
    return NextResponse.json(
      { error: "terminalCode, inboundTrailer, and proNumbers array are required." },
      { status: 400 },
    );
  }
  const manifest = await createCrossDockManifest(user.orgId, {
    manifestNumber: body.manifestNumber,
    terminalCode: body.terminalCode,
    inboundTrailer: body.inboundTrailer,
    outboundTrailer: body.outboundTrailer ?? null,
    dockDoor: body.dockDoor ?? null,
    proNumbers: body.proNumbers,
    totalPallets: body.totalPallets,
    totalWeightKg: body.totalWeightKg,
  });
  return NextResponse.json({ ok: true, manifest }, { status: 201 });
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
    shipmentRef?: string;
    proNumber?: string | null;
    masterBolNumber?: string | null;
    houseBolNumber?: string | null;
    declaredValueMinor?: number | null;
    currency?: string;
    isRestrictedCommodity?: boolean;
  };
  if (!body.shipmentRef?.trim()) {
    return NextResponse.json({ error: "shipmentRef is required." }, { status: 400 });
  }
  const updated = await assignShipmentForwardingNumbers(user.orgId, {
    shipmentRef: body.shipmentRef,
    proNumber: body.proNumber ?? null,
    masterBolNumber: body.masterBolNumber ?? null,
    houseBolNumber: body.houseBolNumber ?? null,
    declaredValueMinor: body.declaredValueMinor ?? null,
    currency: body.currency,
    isRestrictedCommodity: body.isRestrictedCommodity,
  });
  return NextResponse.json({ ok: true, ...updated });
}
