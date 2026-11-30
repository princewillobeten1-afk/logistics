import { NextRequest, NextResponse } from "next/server";
import { requireQaApiAdmin } from "@/lib/qa/admin-guard";
import { executeQaTestRun, type LaunchExecutionInput } from "@/lib/qa/execution-engine";
import { loadQaState } from "@/lib/qa/store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireQaApiAdmin(req, { requireSameOrigin: false });
  if (!auth.ok) return auth.response;
  const state = await loadQaState();
  return NextResponse.json({ ok: true, executions: state.executions });
}

export async function POST(req: NextRequest) {
  const auth = await requireQaApiAdmin(req);
  if (!auth.ok) return auth.response;

  let body: Partial<LaunchExecutionInput> = {};
  try {
    body = (await req.json()) as Partial<LaunchExecutionInput>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.action) {
    return NextResponse.json({ ok: false, error: "Missing required test action." }, { status: 400 });
  }

  try {
    const result = await executeQaTestRun({
      ...(body as LaunchExecutionInput),
      actorEmail: auth.user.email,
      actorRole: auth.user.role,
      origin: auth.origin,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Test execution failed." },
      { status: 400 },
    );
  }
}
