import { resolveExternalApiKey, recordCredentialTestStatus } from "./vault";

export interface EldVehicleLocation {
  provider: "SAMSARA" | "MOTIVE";
  mode: "LIVE" | "SANDBOX";
  externalId: string;
  name: string;
  vin: string | null;
  latitude: number;
  longitude: number;
  speedKph: number | null;
  recordedAt: string;
}

export async function syncEldVehicleLocations(
  orgId: string,
  provider: "SAMSARA" | "MOTIVE",
): Promise<{ mode: "LIVE" | "SANDBOX"; vehicles: EldVehicleLocation[] }> {
  const { apiKey } = await resolveExternalApiKey(orgId, provider);
  if (!apiKey) {
    return {
      mode: "SANDBOX",
      vehicles: [
        {
          provider,
          mode: "SANDBOX",
          externalId: `${provider.toLowerCase()}-veh-01`,
          name: `${provider} Demo Tractor 101`,
          vin: "1FUJGLDR5CSBM1001",
          latitude: 6.5244,
          longitude: 3.3792,
          speedKph: 68,
          recordedAt: new Date().toISOString(),
        },
      ],
    };
  }

  if (provider === "SAMSARA") {
    const res = await fetch("https://api.samsara.com/fleet/vehicles/locations", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      await recordCredentialTestStatus(orgId, "SAMSARA", `HTTP ${res.status}`);
      throw new Error(`Samsara API error (${res.status})`);
    }
    const json = (await res.json()) as { data?: Array<Record<string, unknown>> };
    await recordCredentialTestStatus(orgId, "SAMSARA", "OK");
    return {
      mode: "LIVE",
      vehicles: (json.data ?? []).slice(0, 50).map((v) => {
        const loc = (v.location ?? {}) as Record<string, unknown>;
        return {
          provider: "SAMSARA",
          mode: "LIVE",
          externalId: String(v.id ?? ""),
          name: String(v.name ?? "Vehicle"),
          vin: v.vin ? String(v.vin) : null,
          latitude: Number(loc.latitude ?? 0),
          longitude: Number(loc.longitude ?? 0),
          speedKph: loc.speed ? Number((Number(loc.speed) * 1.60934).toFixed(1)) : null,
          recordedAt: loc.time ? String(loc.time) : new Date().toISOString(),
        };
      }),
    };
  }

  // Motive (KeepTruckin)
  const res = await fetch("https://api.gomotive.com/v1/vehicle_locations", {
    headers: { "X-Api-Key": apiKey },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    await recordCredentialTestStatus(orgId, "MOTIVE", `HTTP ${res.status}`);
    throw new Error(`Motive API error (${res.status})`);
  }
  const json = (await res.json()) as { vehicles?: Array<{ vehicle?: Record<string, unknown> }> };
  await recordCredentialTestStatus(orgId, "MOTIVE", "OK");
  return {
    mode: "LIVE",
    vehicles: (json.vehicles ?? []).slice(0, 50).map((entry) => {
      const v = entry.vehicle ?? {};
      const loc = (v.current_location ?? {}) as Record<string, unknown>;
      return {
        provider: "MOTIVE",
        mode: "LIVE",
        externalId: String(v.id ?? ""),
        name: String(v.number ?? "Vehicle"),
        vin: v.vin ? String(v.vin) : null,
        latitude: Number(loc.lat ?? 0),
        longitude: Number(loc.lon ?? 0),
        speedKph: loc.speed ? Number(loc.speed) : null,
        recordedAt: loc.located_at ? String(loc.located_at) : new Date().toISOString(),
      };
    }),
  };
}
