import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Offline } from "@/app/components";
import {
  VoiceAgentWorkspace,
  type VoiceAgentPrefill,
} from "@/components/voice-agent/voice-agent-workspace";
import { currentUser, may } from "@/lib/auth";
import { queryAs } from "@/lib/db";
import { resolvePublicOrigin } from "@/lib/request-origin";
import {
  getTwilioVoiceConfigPublic,
  listVoiceAutomationRules,
  listVoiceCalls,
} from "@/lib/voice-agent";
import { getWorkspaceSecurityProfile } from "@/lib/workspace-admin";

export const dynamic = "force-dynamic";

export default async function VoiceAgentPage({
  searchParams,
}: {
  searchParams: Promise<VoiceAgentPrefill>;
}) {
  const user = await currentUser();
  if (!user) {
    redirect("/login?next=/voice-agent");
  }

  const prefill = await searchParams;
  const isAdmin = may(user.role, "ADMINISTER");
  const canOperate = may(user.role, "EDIT_SHIPMENT") || isAdmin;
  const canApprove = may(user.role, "APPROVE") || isAdmin;

  let calls, rules, twilioConfig, shipments, warehouses, webhooks: {
    voiceUrl: string;
    statusUrl: string;
  } | null = null;

  try {
    const [
      loadedCalls,
      loadedRules,
      loadedTwilio,
      loadedShipments,
      loadedWarehouses,
      secProfile,
      hdrs,
    ] = await Promise.all([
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
        `SELECT w.id, w.code, w.name,
                COALESCE(l.city, '') AS city,
                COALESCE(l.country, '') AS country,
                w.active
           FROM warehouses w
           LEFT JOIN locations l ON l.id = w.location_id
          ORDER BY w.code
          LIMIT 30`,
        [],
      ),
      isAdmin ? getWorkspaceSecurityProfile(user.orgId).catch(() => null) : Promise.resolve(null),
      headers(),
    ]);

    calls = loadedCalls;
    rules = loadedRules;
    twilioConfig = loadedTwilio;
    shipments = loadedShipments.map((s) => ({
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
    }));
    warehouses = loadedWarehouses.map((w) => ({
      id: w.id,
      code: w.code,
      name: w.name,
      city: w.city ?? "",
      country: w.country ?? "",
      active: w.active !== false,
    }));

    if (isAdmin && secProfile?.webhookToken) {
      const proto = hdrs.get("x-forwarded-proto") === "https";
      const base = resolvePublicOrigin(hdrs, proto).replace(/\/+$/, "");
      const q = `?workspace=${encodeURIComponent(secProfile.webhookToken)}`;
      webhooks = {
        voiceUrl: `${base}/api/webhooks/twilio/voice${q}`,
        statusUrl: `${base}/api/webhooks/twilio/status${q}`,
      };
    }
  } catch (err) {
    return (
      <>
        <div className="page-head">
          <h1>Supply Chain Voice Agent</h1>
        </div>
        <Offline error={err instanceof Error ? err.message : String(err)} />
      </>
    );
  }

  return (
    <VoiceAgentWorkspace
      initialCalls={calls}
      initialRules={rules}
      initialTwilio={twilioConfig}
      initialWebhooks={webhooks}
      shipments={shipments}
      warehouses={warehouses}
      canOperate={canOperate}
      canApprove={canApprove}
      isAdmin={isAdmin}
      prefill={prefill}
    />
  );
}
