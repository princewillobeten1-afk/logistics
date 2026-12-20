import { NextRequest, NextResponse } from "next/server";
import { checkDistributedTenantRateLimit } from "@/lib/distributed-guard";
import { authenticateConnectorApiKey } from "@/lib/integrations/store";
import { recordTemperatureReading, type TempZone } from "@/lib/sectors/cold-chain";

export const dynamic = "force-dynamic";

function extractApiKey(req: NextRequest): string | null {
  const auth = req.headers.get("authorization");
  if (auth && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, "").trim();
  }
  return req.headers.get("x-api-key")?.trim() || null;
}

export async function POST(req: NextRequest) {
  const connector = await authenticateConnectorApiKey(extractApiKey(req));
  if (!connector || connector.status === "PAUSED") {
    return NextResponse.json(
      { error: "Unauthorized. Supply valid IoT/Connector API key via Authorization: Bearer or X-API-Key." },
      { status: 401 },
    );
  }

  const rate = await checkDistributedTenantRateLimit(connector.org_id, "webhook:iot:temp", 180, 60_000);
  if (!rate.allowed) {
    return NextResponse.json({ error: "IoT telemetry rate limit exceeded." }, { status: 429 });
  }

  const body = (await req.json()) as {
    sensorId?: string;
    warehouseCode?: string | null;
    shipmentRef?: string | null;
    tempZone?: TempZone;
    temperatureC?: number;
    humidityPct?: number | null;
    customMinC?: number;
    customMaxC?: number;
  };

  if (!body.sensorId?.trim() || typeof body.temperatureC !== "number") {
    return NextResponse.json(
      { error: "sensorId and numeric temperatureC are required." },
      { status: 400 },
    );
  }

  const result = await recordTemperatureReading(connector.org_id, {
    sensorId: body.sensorId,
    warehouseCode: body.warehouseCode ?? null,
    shipmentRef: body.shipmentRef ?? null,
    tempZone: body.tempZone ?? "CHILLED",
    temperatureC: body.temperatureC,
    humidityPct: body.humidityPct ?? null,
    customMinC: body.customMinC,
    customMaxC: body.customMaxC,
  });

  return NextResponse.json({ ok: true, ...result }, { status: result.excursion ? 202 : 201 });
}
