import { NextRequest, NextResponse } from "next/server";
import { currentUser, may } from "@/lib/auth";
import { resolvePublicOrigin, verifySameOriginMutation } from "@/lib/request-origin";
import { queryAs } from "@/lib/db";
import {
  dispatchOutboundVoiceCall,
  getTwilioVoiceConfigPublic,
  listVoiceAutomationRules,
  listVoiceCalls,
  normalizeDirection,
  normalizePartyRole,
  type VoiceTransport,
  type VoiceTriggerSource,
} from "@/lib/voice-agent";
import { getWorkspaceSecurityProfile } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [calls, rules, twilioConfig, shipments, warehouses] = await Promise.all([
    listVoiceCalls(user.orgId, 120),
    listVoiceAutomationRules(user.orgId),
    getTwilioVoiceConfigPublic(user.orgId),
    queryAs<{
      id: string;
      reference: string;
      state: string;
      customer_ref: string | null;
      origin: Record<string, unknown>;
      destination: Record<string, unknown>;
    }>(
      user.orgId,
      `SELECT id, reference, state, customer_ref, origin, destination
         FROM shipments
        ORDER BY updated_at DESC
        LIMIT 40`,
      [],
    ),
    queryAs<{
      id: string;
      code: string;
      name: string;
      city: string;
      country: string;
      active: boolean;
    }>(
      user.orgId,
      `SELECT id, code, name, city, country, active FROM warehouses LIMIT 30`,
      [],
    ),
  ]);

  const metrics = {
    activeOrQueued: calls.filter((c) =>
      ["QUEUED", "DIALING", "IN_PROGRESS"].includes(c.status),
    ).length,
    completedTotal: calls.filter((c) => c.status === "COMPLETED").length,
    awaitingApproval: calls.filter((c) => c.status === "AWAITING_APPROVAL").length,
    autoUpdatesApplied: calls.reduce((acc, c) => acc + c.appliedUpdates.length, 0),
  };

  return NextResponse.json({
    ok: true,
    calls,
    rules,
    twilio: twilioConfig,
    metrics,
    canOperate: may(user.role, "EDIT_SHIPMENT") || may(user.role, "ADMINISTER"),
    canApprove: may(user.role, "APPROVE") || may(user.role, "ADMINISTER"),
    isAdmin: may(user.role, "ADMINISTER"),
    shipments: shipments.map((s) => ({
      id: s.id,
      reference: s.reference,
      state: s.state,
      customerRef: s.customer_ref ?? null,
      originCity: String(s.origin?.city ?? ""),
      destinationCity: String(s.destination?.city ?? ""),
      originContactName:
        typeof s.origin?.contact_name === "string" ? s.origin.contact_name : null,
      originContactPhone:
        typeof s.origin?.contact_phone === "string" ? s.origin.contact_phone : null,
      destinationContactName:
        typeof s.destination?.contact_name === "string"
          ? s.destination.contact_name
          : null,
      destinationContactPhone:
        typeof s.destination?.contact_phone === "string"
          ? s.destination.contact_phone
          : null,
    })),
    warehouses: warehouses.map((w) => ({
      id: w.id,
      code: w.code,
      name: w.name,
      city: w.city ?? "",
      country: w.country ?? "",
      active: w.active !== false,
    })),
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
  if (!may(user.role, "EDIT_SHIPMENT") && !may(user.role, "ADMINISTER")) {
    return NextResponse.json(
      { error: "Dispatcher or administrator role required to initiate calls." },
      { status: 403 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const direction = normalizeDirection(body.direction ?? "OUTBOUND");
  const partyRole = normalizePartyRole(body.partyRole ?? "WAREHOUSE");
  const counterpartyName = String(body.counterpartyName ?? "").trim();
  const phoneNumber =
    typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : null;
  const shipmentReference =
    typeof body.shipmentReference === "string" && body.shipmentReference.trim()
      ? body.shipmentReference.trim().toUpperCase()
      : null;
  const warehouseCode =
    typeof body.warehouseCode === "string" && body.warehouseCode.trim()
      ? body.warehouseCode.trim().toUpperCase()
      : null;
  const objective = String(body.objective ?? "").trim();
  const triggerSource: VoiceTriggerSource =
    body.triggerSource === "STUDIO" || body.triggerSource === "AGENT_AUTO"
      ? body.triggerSource
      : "MANUAL";
  const transport: VoiceTransport =
    body.transport === "TWILIO_PSTN" ? "TWILIO_PSTN" : "LIVE_STUDIO";
  const voiceName = typeof body.voiceName === "string" ? body.voiceName : "Zephyr";
  const forceApproval = Boolean(body.forceApproval);

  const isHttps = req.nextUrl.protocol === "https:";
  const baseUrl = resolvePublicOrigin(req.headers, isHttps);
  const securityProfile = await getWorkspaceSecurityProfile(user.orgId).catch(
    () => null,
  );

  const result = await dispatchOutboundVoiceCall(user.orgId, {
    direction,
    partyRole,
    counterpartyName,
    phoneNumber,
    shipmentReference,
    warehouseCode,
    objective,
    triggerSource,
    transport,
    voiceName,
    forceApproval,
    createdBy: user.email,
    baseUrl,
    workspaceWebhookToken: securityProfile?.webhookToken ?? null,
  });

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
  }

  return NextResponse.json(
    {
      ok: true,
      call: result.call,
      twilioNote: result.twilioNote ?? null,
    },
    { status: 201 },
  );
}
