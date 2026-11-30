import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requirePlatformOwnerApi } from "@/lib/qa/admin-guard";
import { runSimulatedReplayInOrg } from "@/lib/simulation/engine";
import {
  REPLAY_SCENARIOS,
  type ReplayScenarioId,
} from "@/lib/simulation/fixtures";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

const ALLOWED_SCENARIOS = new Set<string>(Object.keys(REPLAY_SCENARIOS));

export async function POST(req: NextRequest) {
  const auth = await requirePlatformOwnerApi(req);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  let body: { scenarioId?: unknown; testDuplicateReplay?: unknown } = {};
  try {
    body = (await req.json()) as {
      scenarioId?: unknown;
      testDuplicateReplay?: unknown;
    };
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

  const scenarioId =
    typeof body.scenarioId === "string" ? body.scenarioId.trim() : "";
  if (!ALLOWED_SCENARIOS.has(scenarioId)) {
    return NextResponse.json(
      { ok: false, error: "Unknown API/webhook replay scenario." },
      { status: 400 },
    );
  }

  try {
    const result = await runSimulatedReplayInOrg({
      orgId: user.orgId,
      orgName: user.orgName,
      scenarioId: scenarioId as ReplayScenarioId,
      actorEmail: user.email,
      testDuplicateReplay: body.testDuplicateReplay === true,
    });

    for (const path of [
      "/",
      "/simulation",
      "/shipments",
      "/orders",
      "/warehouses",
      "/approvals",
      "/exceptions",
      "/voice-agent",
      "/integrations",
      "/communications",
      "/activity",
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
            : "Simulated replay failed unexpectedly.",
      },
      { status: 500 },
    );
  }
}
