import { NextRequest, NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { fetchExternalCarrierRates } from "@/lib/external/carrier-aggregators";
import { verifySameOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ ok: false, error: "Cross-origin request rejected." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Authentication required." }, { status: 401 });

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const provider = String(body.provider ?? "EASYPOST").toUpperCase() === "TERMINAL_AFRICA" ? "TERMINAL_AFRICA" : "EASYPOST";
  try {
    const out = await fetchExternalCarrierRates(user.orgId, {
      provider,
      originCity: String(body.originCity ?? "Lagos"),
      originCountry: String(body.originCountry ?? (provider === "TERMINAL_AFRICA" ? "NG" : "US")),
      destinationCity: String(body.destinationCity ?? "Abuja"),
      destinationCountry: String(body.destinationCountry ?? (provider === "TERMINAL_AFRICA" ? "NG" : "US")),
      weightKg: Number(body.weightKg ?? 10),
    });
    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Carrier rate lookup failed." },
      { status: 400 },
    );
  }
}
