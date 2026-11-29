import { headers } from "next/headers";
import { Offline } from "@/app/components";
import { listChannels } from "@/app/settings/channel-actions";
import {
  CustomerSupportHub,
  type HubAgentAction,
  type HubChannelSummary,
  type HubConversation,
} from "@/components/support/customer-support-hub";
import { currentUser, may } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

type ConversationRow = {
  id: string;
  channel: string;
  external_id: string;
  display_name: string | null;
  escalated_at: Date | null;
  escalation_reason: string | null;
  draft: Record<string, unknown> | null;
  last_seen_at: Date;
  reference: string | null;
  messages: string;
  last_message: string | null;
  last_direction: string | null;
};

type AgentActionRow = {
  kind: string;
  state: string;
  created_at: Date;
  reference: string | null;
  last_error: string | null;
};

async function conversations() {
  return query<ConversationRow>(
    `SELECT c.id, c.channel, c.external_id, c.display_name, c.escalated_at,
            c.escalation_reason, c.draft, c.last_seen_at, s.reference,
            (SELECT count(*)::text FROM communications m WHERE m.contact_id = c.id)
              AS messages,
            (SELECT m.body FROM communications m WHERE m.contact_id = c.id
              ORDER BY m.created_at DESC LIMIT 1) AS last_message,
            (SELECT m.direction FROM communications m WHERE m.contact_id = c.id
              ORDER BY m.created_at DESC LIMIT 1) AS last_direction
       FROM channel_contacts c
       LEFT JOIN shipments s ON s.id = c.last_shipment_id
      ORDER BY c.escalated_at DESC NULLS LAST, c.last_seen_at DESC
      LIMIT 50`,
  );
}

async function agentActions() {
  return query<AgentActionRow>(
    `SELECT w.kind, w.state, w.created_at, w.last_error, s.reference
       FROM work_items w
       LEFT JOIN shipments s ON s.id = w.shipment_id
      WHERE w.kind LIKE 'support.%'
      ORDER BY w.created_at DESC
      LIMIT 25`,
  );
}

async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function Support() {
  let threads: ConversationRow[];
  let actions: AgentActionRow[];
  let rawChannels: Awaited<ReturnType<typeof listChannels>>;
  const [user, origin] = await Promise.all([currentUser(), requestOrigin()]);

  try {
    [threads, actions, rawChannels] = await Promise.all([
      conversations(),
      agentActions(),
      listChannels(),
    ]);
  } catch (error) {
    return (
      <>
        <div className="page-head">
          <h1>Customer Support Hub</h1>
        </div>
        <Offline error={error instanceof Error ? error.message : String(error)} />
      </>
    );
  }

  const escalatedCount = threads.filter((t) => t.escalated_at).length;
  const draftingCount = threads.filter((t) => !t.escalated_at && t.draft).length;
  const customerChannels = rawChannels.filter(
    (c) => c.channel === "WIDGET" || c.channel === "WHATSAPP" || c.channel === "TELEGRAM",
  );
  const liveChannelsCount = customerChannels.filter(
    (c) => c.state === "VERIFIED" && c.enabled,
  ).length;

  const serializedThreads: HubConversation[] = threads.map((t) => ({
    ...t,
    escalated_at: t.escalated_at ? new Date(t.escalated_at).toISOString() : null,
    last_seen_at: new Date(t.last_seen_at).toISOString(),
  }));

  const serializedActions: HubAgentAction[] = actions.map((a) => ({
    ...a,
    created_at: new Date(a.created_at).toISOString(),
  }));

  const serializedChannels: HubChannelSummary[] = customerChannels.map((c) => ({
    ...c,
    verified_at: c.verified_at ? new Date(c.verified_at).toISOString() : null,
    last_inbound_at: c.last_inbound_at
      ? new Date(c.last_inbound_at).toISOString()
      : null,
  }));

  return (
    <>
      <div className="page-head">
        <h1>Customer Support Hub</h1>
        <p>
          Manage the customer-facing AI bots deployed on your Website Chat
          widget, WhatsApp Business number, and Telegram bot. Review customer
          escalations, test replies in the sandbox, and configure your embeddable
          widget without exposing internal carrier rates.
        </p>
      </div>

      <dl className="tiles">
        <div className="tile alert">
          <dt>Needs a person</dt>
          <dd>{escalatedCount}</dd>
          <small>escalated by your customer bots</small>
        </div>
        <div className="tile warn">
          <dt>Mid-booking</dt>
          <dd>{draftingCount}</dd>
          <small>order details being collected</small>
        </div>
        <div className="tile">
          <dt>Conversations</dt>
          <dd>{threads.length}</dd>
          <small>across Web, WhatsApp &amp; Telegram</small>
        </div>
        <div className="tile ok">
          <dt>Live channels</dt>
          <dd>{liveChannelsCount}</dd>
          <small>of {customerChannels.length || 3} customer bot channels</small>
        </div>
      </dl>

      <CustomerSupportHub
        threads={serializedThreads}
        actions={serializedActions}
        channels={serializedChannels}
        origin={origin}
        orgName={user?.orgName ?? "Your Workspace"}
        canAdmin={Boolean(user && may(user.role, "ADMINISTER"))}
      />
    </>
  );
}
