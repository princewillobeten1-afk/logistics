import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { resolvePublicOrigin, verifySameOriginMutation } from "@/lib/request-origin";
import {
  disconnectTwilioVoiceConfig,
  dispatchOutboundVoiceCall,
  getTwilioVoiceConfigPublic,
  saveTwilioVoiceConfig,
  validateE164Phone,
} from "@/lib/voice-agent";
import { getWorkspaceSecurityProfile } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Administrator role required to view Twilio telephony settings." },
      { status: 403 },
    );
  }

  const [config, profile] = await Promise.all([
    getTwilioVoiceConfigPublic(user.orgId),
    getWorkspaceSecurityProfile(user.orgId).catch(() => null),
  ]);

  const isHttps = req.nextUrl.protocol === "https:";
  const baseUrl = resolvePublicOrigin(req.headers, isHttps).replace(/\/+$/, "");
  const tokenParam = profile?.webhookToken
    ? `?workspace=${encodeURIComponent(profile.webhookToken)}`
    : "";

  return NextResponse.json({
    ok: true,
    config,
    webhooks: {
      voiceUrl: `${baseUrl}/api/webhooks/twilio/voice${tokenParam}`,
      statusUrl: `${baseUrl}/api/webhooks/twilio/status${tokenParam}`,
    },
  });
}

export async function POST(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Administrator role required to configure Twilio telephony." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.action === "test_dial") {
    const phoneCheck = validateE164Phone(body.toNumber);
    if (!phoneCheck.valid || !phoneCheck.normalized) {
      return NextResponse.json(
        { ok: false, error: phoneCheck.error || "Provide a valid E.164 phone number." },
        { status: 400 },
      );
    }
    const isHttps = req.nextUrl.protocol === "https:";
    const baseUrl = resolvePublicOrigin(req.headers, isHttps);
    const profile = await getWorkspaceSecurityProfile(user.orgId).catch(() => null);
    const result = await dispatchOutboundVoiceCall(user.orgId, {
      direction: "OUTBOUND",
      partyRole: "WAREHOUSE",
      counterpartyName:
        typeof body.counterpartyName === "string" && body.counterpartyName.trim()
          ? body.counterpartyName.trim()
          : "Twilio Test Line",
      phoneNumber: phoneCheck.normalized,
      objective:
        "Connectivity test call from LogisOps Supply Chain Voice Agent confirming live Twilio Voice bridge.",
      triggerSource: "MANUAL",
      transport: "TWILIO_PSTN",
      createdBy: user.email,
      baseUrl,
      workspaceWebhookToken: profile?.webhookToken ?? null,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    return NextResponse.json({
      ok: true,
      call: result.call,
      twilioNote: result.twilioNote ?? null,
    });
  }

  const saved = await saveTwilioVoiceConfig(user.orgId, {
    accountSid: typeof body.accountSid === "string" ? body.accountSid : undefined,
    authToken: typeof body.authToken === "string" ? body.authToken : undefined,
    fromNumber: typeof body.fromNumber === "string" ? body.fromNumber : undefined,
    defaultVoice: typeof body.defaultVoice === "string" ? body.defaultVoice : undefined,
    enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
  });

  if (!saved.ok) {
    return NextResponse.json({ ok: false, error: saved.error }, { status: 400 });
  }

  return NextResponse.json({ ok: true, config: saved.config });
}

export async function DELETE(req: NextRequest) {
  if (!verifySameOriginMutation(req)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Administrator role required." },
      { status: 403 },
    );
  }
  await disconnectTwilioVoiceConfig(user.orgId);
  return NextResponse.json({
    ok: true,
    config: await getTwilioVoiceConfigPublic(user.orgId),
  });
}
