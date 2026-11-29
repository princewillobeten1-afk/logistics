import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { verifySameOriginMutation } from "@/lib/request-origin";
import {
  finalizeVoiceCallOutcome,
  type VoiceTranscriptTurn,
} from "@/lib/voice-agent";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json({ error: "Insufficient permissions." }, { status: 403 });
  }

  const { id } = await context.params;
  let body: {
    transcript?: unknown;
    durationSec?: unknown;
    status?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }

  const transcript: VoiceTranscriptTurn[] = Array.isArray(body.transcript)
    ? body.transcript
        .filter(
          (t): t is Record<string, unknown> => Boolean(t && typeof t === "object"),
        )
        .map((t): VoiceTranscriptTurn => {
          const speaker: VoiceTranscriptTurn["speaker"] =
            t.speaker === "agent"
              ? "agent"
              : t.speaker === "counterparty"
                ? "counterparty"
                : "system";
          return {
            speaker,
            text: typeof t.text === "string" ? t.text : "",
            at: typeof t.at === "string" ? t.at : new Date().toISOString(),
          };
        })
        .filter((t) => t.text.trim().length > 0)
    : [];

  const durationSec =
    typeof body.durationSec === "number" && Number.isFinite(body.durationSec)
      ? Math.max(0, Math.round(body.durationSec))
      : undefined;

  const status = body.status === "FAILED" ? "FAILED" : "COMPLETED";

  const result = await finalizeVoiceCallOutcome(user.orgId, id, {
    transcript,
    durationSec,
    actor: user.email,
    status,
  });

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 404 });
  }

  return NextResponse.json({
    ok: true,
    call: result.call,
    outcome: result.outcome,
  });
}
