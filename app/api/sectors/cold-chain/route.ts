import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  createColdStorageLot,
  listColdStorageLots,
  listTemperatureReadings,
  recordTemperatureReading,
  type TempZone,
} from "@/lib/sectors/cold-chain";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const [lots, readings] = await Promise.all([
    listColdStorageLots(user.orgId),
    listTemperatureReadings(user.orgId, 40),
  ]);
  return NextResponse.json({ ok: true, lots, readings });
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
    kind?: "LOT" | "READING";
    lpnCode?: string;
    warehouseId?: string | null;
    warehouseCode?: string | null;
    sku?: string;
    lotNumber?: string;
    tempZone?: TempZone;
    targetBinZone?: TempZone;
    palletCount?: number;
    palletDayRateMinor?: number;
    currency?: string;
    expiresAt?: string | null;
    sensorId?: string;
    shipmentRef?: string | null;
    temperatureC?: number;
    humidityPct?: number | null;
  };

  if (body.kind === "READING") {
    if (!body.sensorId?.trim() || typeof body.temperatureC !== "number") {
      return NextResponse.json({ error: "sensorId and numeric temperatureC are required." }, { status: 400 });
    }
    const result = await recordTemperatureReading(user.orgId, {
      sensorId: body.sensorId,
      warehouseCode: body.warehouseCode ?? null,
      shipmentRef: body.shipmentRef ?? null,
      tempZone: body.tempZone ?? "CHILLED",
      temperatureC: body.temperatureC,
      humidityPct: body.humidityPct ?? null,
    });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  }

  if (!body.sku?.trim() || !body.lotNumber?.trim() || !body.tempZone) {
    return NextResponse.json(
      { error: "sku, lotNumber, and tempZone ('FROZEN' | 'CHILLED' | 'AMBIENT') are required." },
      { status: 400 },
    );
  }
  try {
    const lot = await createColdStorageLot(user.orgId, {
      lpnCode: body.lpnCode,
      warehouseId: body.warehouseId ?? null,
      warehouseCode: body.warehouseCode ?? null,
      sku: body.sku,
      lotNumber: body.lotNumber,
      tempZone: body.tempZone,
      targetBinZone: body.targetBinZone,
      palletCount: body.palletCount,
      palletDayRateMinor: body.palletDayRateMinor,
      currency: body.currency,
      expiresAt: body.expiresAt ?? null,
    });
    return NextResponse.json({ ok: true, lot }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create cold storage lot." },
      { status: 409 },
    );
  }
}
