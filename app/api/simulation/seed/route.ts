import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requirePlatformOwnerApi } from "@/lib/qa/admin-guard";
import { seedFictionalCompanyIntoOrg } from "@/lib/simulation/engine";
import {
  FICTIONAL_COMPANY_PRESETS,
  type FictionalCompanyPresetId,
} from "@/lib/simulation/fixtures";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

const ALLOWED_PRESETS = new Set<string>(Object.keys(FICTIONAL_COMPANY_PRESETS));

export async function POST(req: NextRequest) {
  const auth = await requirePlatformOwnerApi(req);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  let body: { presetId?: unknown } = {};
  try {
    body = (await req.json()) as { presetId?: unknown };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON payload." },
      { status: 400 },
    );
  }

  const tampering = detectWorkspaceTampering(req, user.orgId, body);
  if (tampering) {
    return NextResponse.json({ ok: false, error: tampering }, { status: 403 });
  }

  const presetId = typeof body.presetId === "string" ? body.presetId.trim() : "";
  if (!ALLOWED_PRESETS.has(presetId)) {
    return NextResponse.json(
      { ok: false, error: "Unknown fictional company preset." },
      { status: 400 },
    );
  }

  try {
    const result = await seedFictionalCompanyIntoOrg(
      user.orgId,
      presetId as FictionalCompanyPresetId,
      user.email,
    );

    for (const path of [
      "/",
      "/simulation",
      "/shipments",
      "/orders",
      "/warehouses",
      "/carriers",
      "/fleet",
      "/customers",
      "/approvals",
      "/exceptions",
      "/voice-agent",
      "/integrations",
      "/map",
      "/intelligence",
    ]) {
      revalidatePath(path);
    }

    return NextResponse.json({ ok: true, result }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Failed to seed fictional company data.",
      },
      { status: 500 },
    );
  }
}
