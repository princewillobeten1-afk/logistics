import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  listVoiceAutomationRules,
  updateVoiceAutomationRule,
  type VoiceAutonomyMode,
} from "@/lib/voice-agent";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rules = await listVoiceAutomationRules(user.orgId);
  return NextResponse.json({ ok: true, rules });
}

export async function PATCH(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Dispatcher or administrator role required." },
      { status: 403 },
    );
  }

  let body: {
    ruleKey?: unknown;
    enabled?: unknown;
    autonomyMode?: unknown;
    scriptFocus?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const ruleKey = typeof body.ruleKey === "string" ? body.ruleKey.trim() : "";
  if (!ruleKey) {
    return NextResponse.json({ error: "ruleKey is required." }, { status: 400 });
  }

  const autonomyMode: VoiceAutonomyMode | undefined =
    body.autonomyMode === "REQUIRE_APPROVAL"
      ? "REQUIRE_APPROVAL"
      : body.autonomyMode === "AUTO_CALL"
        ? "AUTO_CALL"
        : undefined;

  const updated = await updateVoiceAutomationRule(user.orgId, ruleKey, {
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
    autonomyMode,
    scriptFocus: typeof body.scriptFocus === "string" ? body.scriptFocus : undefined,
  });

  if (!updated) {
    return NextResponse.json({ error: "Automation rule not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, rule: updated });
}
