import { NextRequest, NextResponse } from "next/server";
import { resolvePublicOrigin } from "@/lib/request-origin";
import {
  buildTwimlGatherResponse,
  dispatchOutboundVoiceCall,
  generateTwilioVoiceTurnReply,
  getTwilioVoiceConfigInternal,
  getVoiceCallById,
  getVoiceCallByTwilioSid,
  updateVoiceCall,
  verifyTwilioSignature,
} from "@/lib/voice-agent";
import { resolveOrgByWebhookToken } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

async function parseTwilioForm(req: NextRequest): Promise<Record<string, string>> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/x-www-form-urlencoded")) {
    const raw = await req.text();
    const params = new URLSearchParams(raw);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }
  try {
    const json = (await req.json()) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(json)) {
      if (v != null) out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

function twimlResponse(xml: string, status = 200) {
  return new NextResponse(xml, {
    status,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(req: NextRequest) {
  const workspaceToken = req.nextUrl.searchParams.get("workspace")?.trim() || null;
  const callIdParam = req.nextUrl.searchParams.get("callId")?.trim() || null;

  if (!workspaceToken) {
    return NextResponse.json(
      { error: "Workspace webhook token is required (?workspace=<token>)." },
      { status: 401 },
    );
  }

  const org = await resolveOrgByWebhookToken(workspaceToken);
  if (!org) {
    return NextResponse.json({ error: "Unknown workspace." }, { status: 403 });
  }

  const formParams = await parseTwilioForm(req);
  const cfg = await getTwilioVoiceConfigInternal(org.id);

  // Fail closed: require valid X-Twilio-Signature whenever Twilio auth token is configured
  if (!cfg.authToken) {
    return NextResponse.json(
      { error: "Twilio Voice authentication token is not configured for this workspace." },
      { status: 503 },
    );
  }

  const isHttps =
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https";
  const publicBase = resolvePublicOrigin(req.headers, isHttps).replace(/\/+$/, "");
  const fullWebhookUrl = `${publicBase}${req.nextUrl.pathname}${req.nextUrl.search}`;
  const signature = req.headers.get("x-twilio-signature");

  const validSig =
    verifyTwilioSignature(cfg.authToken, fullWebhookUrl, formParams, signature) ||
    verifyTwilioSignature(cfg.authToken, req.url, formParams, signature);

  if (!validSig) {
    return NextResponse.json({ error: "Invalid Twilio request signature." }, { status: 403 });
  }

  const twilioCallSid = formParams.CallSid?.trim() || null;
  const callerFrom = formParams.From?.trim() || null;
  const speechResult = formParams.SpeechResult?.trim() || "";

  let call =
    (callIdParam ? await getVoiceCallById(org.id, callIdParam) : null) ??
    (twilioCallSid ? await getVoiceCallByTwilioSid(org.id, twilioCallSid) : null);

  if (!call) {
    // Inbound call arriving on Twilio phone number
    const created = await dispatchOutboundVoiceCall(org.id, {
      direction: "INBOUND",
      partyRole: "CUSTOMER",
      counterpartyName: callerFrom || "Inbound Caller",
      phoneNumber: callerFrom,
      objective: "Handle inbound supply-chain phone inquiry and coordinate next steps.",
      triggerSource: "INBOUND_TWILIO",
      transport: "TWILIO_PSTN",
      createdBy: "twilio-inbound",
    });
    if (!created.ok) {
      return twimlResponse(
        buildTwimlGatherResponse({
          sayText: `Thank you for calling ${org.name}. Please try again shortly.`,
          hangup: true,
        }),
      );
    }
    call = created.call;
    if (twilioCallSid) {
      const linked = await updateVoiceCall(org.id, call.id, {
        status: "IN_PROGRESS",
        twilio_call_sid: twilioCallSid,
      });
      if (linked) call = linked;
    }
  } else if (call.status !== "IN_PROGRESS") {
    const updated = await updateVoiceCall(org.id, call.id, {
      status: "IN_PROGRESS",
      ...(twilioCallSid && !call.twilioCallSid ? { twilio_call_sid: twilioCallSid } : {}),
    });
    if (updated) call = updated;
  }

  const nextActionUrl = `${publicBase}/api/webhooks/twilio/voice?callId=${encodeURIComponent(call.id)}&workspace=${encodeURIComponent(workspaceToken)}`;

  // First turn (greeting) when no caller speech has been captured yet
  if (!speechResult) {
    const greeting =
      call.direction === "OUTBOUND"
        ? `Hello ${call.counterpartyName}, this is the ${org.name} logistics voice coordinator calling regarding ${call.shipmentReference ?? call.warehouseCode ?? "your active shipment"}. ${call.objective} Could you confirm the latest status or dock slot?`
        : `Hello, you have reached the ${org.name} autonomous supply chain desk. How can I assist with your shipment, warehouse arrival, or supplier pickup today?`;

    const updatedTranscript = [
      ...call.transcript,
      { speaker: "agent" as const, text: greeting, at: new Date().toISOString() },
    ];
    await updateVoiceCall(org.id, call.id, {
      status: "IN_PROGRESS",
      transcript: updatedTranscript,
    });

    return twimlResponse(
      buildTwimlGatherResponse({
        sayText: greeting,
        actionUrl: nextActionUrl,
        hangup: false,
      }),
    );
  }

  // Subsequent conversational turn backed by Gemini 4 Hydrogen
  const turn = await generateTwilioVoiceTurnReply(org.id, org.name, call, speechResult);
  const nowIso = new Date().toISOString();
  const updatedTranscript = [
    ...call.transcript,
    { speaker: "counterparty" as const, text: speechResult, at: nowIso },
    { speaker: "agent" as const, text: turn.reply, at: nowIso },
  ];
  await updateVoiceCall(org.id, call.id, {
    status: "IN_PROGRESS",
    transcript: updatedTranscript,
  });

  return twimlResponse(
    buildTwimlGatherResponse({
      sayText: turn.reply,
      actionUrl: nextActionUrl,
      hangup: turn.shouldHangup,
    }),
  );
}
