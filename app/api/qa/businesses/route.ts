import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { createSimulatedBusiness } from "@/lib/qa/business-engine";
import { loadQaState } from "@/lib/qa/store";
import type { SimulatedBusinessConfig } from "@/lib/qa/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;
  const state = await loadQaState();
  return NextResponse.json({ ok: true, businesses: state.businesses });
}

export async function POST(req: NextRequest) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  let body: Partial<SimulatedBusinessConfig> = {};
  try {
    body = (await req.json()) as Partial<SimulatedBusinessConfig>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  try {
    const business = await createSimulatedBusiness({
      config: body,
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      origin: auth.origin,
    });
    return NextResponse.json({ ok: true, business }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Failed to create simulated business." },
      { status: 500 },
    );
  }
}
