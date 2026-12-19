import { resolveExternalApiKey, recordCredentialTestStatus } from "./vault";

export interface ExternalCarrierRate {
  provider: "EASYPOST" | "TERMINAL_AFRICA";
  mode: "LIVE" | "SANDBOX";
  rateId: string;
  carrier: string;
  service: string;
  amountMajor: number;
  currency: string;
  estDeliveryDays: number | null;
}

export async function fetchExternalCarrierRates(
  orgId: string,
  input: {
    provider: "EASYPOST" | "TERMINAL_AFRICA";
    originCity: string;
    originCountry: string;
    destinationCity: string;
    destinationCountry: string;
    weightKg: number;
  },
): Promise<{ mode: "LIVE" | "SANDBOX"; rates: ExternalCarrierRate[] }> {
  const { apiKey } = await resolveExternalApiKey(orgId, input.provider);
  const wt = Math.max(0.5, Number(input.weightKg) || 1);

  if (!apiKey) {
    if (input.provider === "TERMINAL_AFRICA") {
      return {
        mode: "SANDBOX",
        rates: [
          {
            provider: "TERMINAL_AFRICA",
            mode: "SANDBOX",
            rateId: `ta_sbx_${Date.now()}_1`,
            carrier: "GIG Logistics (Sandbox)",
            service: "Express Door-to-Door",
            amountMajor: Math.round(4500 + wt * 650),
            currency: "NGN",
            estDeliveryDays: 2,
          },
          {
            provider: "TERMINAL_AFRICA",
            mode: "SANDBOX",
            rateId: `ta_sbx_${Date.now()}_2`,
            carrier: "DHL Africa (Sandbox)",
            service: "Priority Air",
            amountMajor: Math.round(12000 + wt * 1400),
            currency: "NGN",
            estDeliveryDays: 1,
          },
        ],
      };
    }
    return {
      mode: "SANDBOX",
      rates: [
        {
          provider: "EASYPOST",
          mode: "SANDBOX",
          rateId: `ep_sbx_${Date.now()}_1`,
          carrier: "UPS (Sandbox)",
          service: "Ground",
          amountMajor: Number((12.5 + wt * 1.4).toFixed(2)),
          currency: "USD",
          estDeliveryDays: 4,
        },
        {
          provider: "EASYPOST",
          mode: "SANDBOX",
          rateId: `ep_sbx_${Date.now()}_2`,
          carrier: "FedEx (Sandbox)",
          service: "2Day",
          amountMajor: Number((28.0 + wt * 2.8).toFixed(2)),
          currency: "USD",
          estDeliveryDays: 2,
        },
      ],
    };
  }

  if (input.provider === "EASYPOST") {
    const auth = Buffer.from(`${apiKey}:`).toString("base64");
    const res = await fetch("https://api.easypost.com/v2/shipments", {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        shipment: {
          from_address: { city: input.originCity, country: input.originCountry || "US" },
          to_address: { city: input.destinationCity, country: input.destinationCountry || "US" },
          parcel: { weight: Number((wt * 35.274).toFixed(1)) }, // oz
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      await recordCredentialTestStatus(orgId, "EASYPOST", `HTTP ${res.status}`);
      throw new Error(`EasyPost API error (${res.status})`);
    }
    const data = (await res.json()) as { rates?: Array<Record<string, unknown>> };
    await recordCredentialTestStatus(orgId, "EASYPOST", "OK");
    return {
      mode: "LIVE",
      rates: (data.rates ?? []).slice(0, 8).map((r) => ({
        provider: "EASYPOST",
        mode: "LIVE",
        rateId: String(r.id ?? ""),
        carrier: String(r.carrier ?? "Carrier"),
        service: String(r.service ?? "Standard"),
        amountMajor: Number(r.rate ?? 0),
        currency: String(r.currency ?? "USD"),
        estDeliveryDays: r.est_delivery_days ? Number(r.est_delivery_days) : null,
      })),
    };
  }

  // Terminal Africa live rates check
  const res = await fetch("https://api.terminal.africa/v1/rates/shipment", {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    await recordCredentialTestStatus(orgId, "TERMINAL_AFRICA", `HTTP ${res.status}`);
    throw new Error(`Terminal Africa API error (${res.status})`);
  }
  const data = (await res.json()) as { data?: Array<Record<string, unknown>> };
  await recordCredentialTestStatus(orgId, "TERMINAL_AFRICA", "OK");
  return {
    mode: "LIVE",
    rates: (data.data ?? []).slice(0, 8).map((r) => ({
      provider: "TERMINAL_AFRICA",
      mode: "LIVE",
      rateId: String(r.rate_id ?? r.id ?? ""),
      carrier: String(r.carrier_name ?? "Carrier"),
      service: String(r.carrier_rate_description ?? "Standard"),
      amountMajor: Number(r.amount ?? 0),
      currency: String(r.currency ?? "NGN"),
      estDeliveryDays: r.delivery_time ? Number(String(r.delivery_time).replace(/[^0-9]/g, "")) || null : null,
    })),
  };
}
