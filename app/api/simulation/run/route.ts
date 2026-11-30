import { NextRequest, NextResponse } from "next/server";
import { requirePlatformOwnerApi } from "@/lib/qa/admin-guard";
import {
  ALL_SIMULATION_SUITES,
  runFullLogisticsSimulation,
} from "@/lib/simulation/engine";
import type { SimulationSuiteId } from "@/lib/simulation/fixtures";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

const ALLOWED_SUITES = new Set<string>(ALL_SIMULATION_SUITES);

export async function POST(req: NextRequest) {
  const auth = await requirePlatformOwnerApi(req);
  if (!auth.ok) return auth.response;
  const user = auth.user;

  let body: { suites?: unknown } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) {
      body = JSON.parse(raw) as { suites?: unknown };
    }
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

  let requestedSuites: SimulationSuiteId[] | undefined;
  if (Array.isArray(body.suites) && body.suites.length > 0) {
    const filtered = body.suites
      .map((s) => String(s))
      .filter((s): s is SimulationSuiteId => ALLOWED_SUITES.has(s));
    if (filtered.length === 0) {
      return NextResponse.json(
        { ok: false, error: "No valid simulation suites selected." },
        { status: 400 },
      );
    }
    requestedSuites = filtered;
  }

  try {
    const report = await runFullLogisticsSimulation({
      suites: requestedSuites,
      actorEmail: user.email,
    });
    return NextResponse.json({ ok: true, report });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Simulation run encountered an unexpected error.",
      },
      { status: 500 },
    );
  }
}
