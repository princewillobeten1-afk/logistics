import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { currentUser, may } from "@/lib/auth";
import {
  getWorkspaceSlackConfig,
  saveWorkspaceSlackConfig,
  testWorkspaceSlackAlert,
} from "@/lib/dispatch/handover";
import { verifySameOriginMutation } from "@/lib/request-origin";
import { detectWorkspaceTampering } from "@/lib/tenant-guard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }
  const tamper = detectWorkspaceTampering(req, user.orgId);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { ok: false, error: "Administrator access required." },
      { status: 403 },
    );
  }

  const config = await getWorkspaceSlackConfig(user.orgId);
  return NextResponse.json({ ok: true, config });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json(
      { ok: false, error: "Cross-origin request rejected." },
      { status: 403 },
    );
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Authentication required." },
      { status: 401 },
    );
  }
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { ok: false, error: "Administrator access required." },
      { status: 403 },
    );
  }

  let body: { action?: string; webhookUrl?: string; channelLabel?: string };
  try {
    body = (await req.json()) as { action?: string; webhookUrl?: string; channelLabel?: string };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 },
    );
  }

  const tamper = detectWorkspaceTampering(req, user.orgId, body as Record<string, unknown>);
  if (tamper) {
    return NextResponse.json({ ok: false, error: tamper }, { status: 403 });
  }

  const action = (body.action ?? "save").trim().toLowerCase();

  if (action === "test") {
    const res = await testWorkspaceSlackAlert(user.orgId);
    if (!res.ok) {
      return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
    }
    return NextResponse.json({ ok: true, tested: true });
  }

  try {
    const config = await saveWorkspaceSlackConfig({
      orgId: user.orgId,
      webhookUrl: action === "clear" ? null : body.webhookUrl ?? null,
      channelLabel: body.channelLabel ?? null,
    });
    revalidatePath("/settings");
    return NextResponse.json({ ok: true, config });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to save Slack configuration.",
      },
      { status: 400 },
    );
  }
}
