"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  Bot,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  Inbox,
  LifeBuoy,
  MessageCircle,
  MessageSquare,
  Send,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { saveCustomerWidgetConfigAction } from "@/app/support/actions";
import { Empty, Panel, Pill, ShipmentLink } from "@/app/components";
import { relative } from "@/lib/format";

export interface HubConversation {
  id: string;
  channel: string;
  external_id: string;
  display_name: string | null;
  escalated_at: string | null;
  escalation_reason: string | null;
  draft: Record<string, unknown> | null;
  last_seen_at: string;
  reference: string | null;
  messages: string;
  last_message: string | null;
  last_direction: string | null;
}

export interface HubAgentAction {
  kind: string;
  state: string;
  created_at: string;
  reference: string | null;
  last_error: string | null;
}

export interface HubChannelSummary {
  channel: string;
  display_name: string;
  state: string;
  enabled: boolean;
  config: Record<string, unknown>;
  has_credentials: boolean;
  verified_at: string | null;
  last_inbound_at: string | null;
  last_error: string | null;
}

type HubTab = "inbox" | "sandbox" | "deploy";
type ChannelFilter = "ALL" | "WIDGET" | "WHATSAPP" | "TELEGRAM";
type SandboxChannel = "WEBSITE_CHAT" | "WHATSAPP" | "TELEGRAM";

interface SandboxTurn {
  role: "customer" | "agent";
  text: string;
  at: string;
}

const SANDBOX_PROMPTS: Record<SandboxChannel, string[]> = {
  WEBSITE_CHAT: [
    "Where is my shipment right now?",
    "Book a shipment of 2 pallets of electronics (450 kg) from Lagos to London",
    "My delivery is delayed — can you update the ETA or escalate to an operator?",
  ],
  WHATSAPP: [
    "Hi, checking delivery status on my cargo",
    "We need to ship 12 cartons of textiles from Rotterdam to Berlin tomorrow",
    "Can I change the drop-off contact phone number on my order?",
  ],
  TELEGRAM: [
    "Track my active shipment please",
    "Create a new air freight booking from Dubai to Nairobi, 180 kg",
    "The receiver warehouse is closed until 2pm, please notify dispatch",
  ],
};

function draftSummary(draft: Record<string, unknown> | null): string | null {
  if (!draft) return null;
  const parts = Object.entries(draft)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${v}`);
  return parts.length ? parts.join(" · ") : null;
}

function normalizeChannelFilter(channel: string): ChannelFilter {
  const upper = channel.toUpperCase();
  if (upper === "WHATSAPP") return "WHATSAPP";
  if (upper === "TELEGRAM") return "TELEGRAM";
  return "WIDGET";
}

function channelStatusLabel(row?: HubChannelSummary): string {
  if (!row) return "NOT CONNECTED";
  if (row.state === "ERROR") return "ERROR";
  if (row.state === "VERIFIED") return row.enabled ? "LIVE" : "CONNECTED";
  return "NOT CONNECTED";
}

export function CustomerSupportHub({
  threads,
  actions,
  channels,
  origin,
  orgName,
  canAdmin,
}: {
  threads: HubConversation[];
  actions: HubAgentAction[];
  channels: HubChannelSummary[];
  origin: string;
  orgName: string;
  canAdmin: boolean;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<HubTab>("inbox");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("ALL");

  // Customer Bot Sandbox state
  const [sandboxChannel, setSandboxChannel] = useState<SandboxChannel>("WEBSITE_CHAT");
  const [sandboxRef, setSandboxRef] = useState("");
  const [sandboxInput, setSandboxInput] = useState("");
  const [sandboxTurns, setSandboxTurns] = useState<SandboxTurn[]>([]);
  const [sandboxSending, setSandboxSending] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [createdShipmentRef, setCreatedShipmentRef] = useState<string | null>(null);
  const [createdOrderRef, setCreatedOrderRef] = useState<string | null>(null);
  const [sandboxDraft, setSandboxDraft] = useState<Record<string, unknown> | null>(null);
  const [sessionKey, setSessionKey] = useState<string>(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = window.localStorage.getItem("logisops_hub_sandbox_session_v1");
        if (saved && saved.trim()) return saved.trim();
        const generated = `hub-sandbox:${Math.random().toString(36).slice(2, 10)}`;
        window.localStorage.setItem("logisops_hub_sandbox_session_v1", generated);
        return generated;
      } catch {
        // Ignore storage errors
      }
    }
    return "hub-sandbox:default";
  });
  const sandboxEndRef = useRef<HTMLDivElement>(null);

  // Deploy & Website Chat Widget config state
  const widgetRow = channels.find((c) => c.channel === "WIDGET");
  const whatsappRow = channels.find((c) => c.channel === "WHATSAPP");
  const telegramRow = channels.find((c) => c.channel === "TELEGRAM");

  const [botName, setBotName] = useState(
    String(widgetRow?.config?.bot_name ?? `${orgName} Support`),
  );
  const [welcomeMessage, setWelcomeMessage] = useState(
    String(
      widgetRow?.config?.welcome_message ??
        "Ask about your shipment status, book a new order, or request a route update.",
    ),
  );
  const [escalationEmail, setEscalationEmail] = useState(
    String(widgetRow?.config?.escalation_email ?? ""),
  );
  const [allowedOrigins, setAllowedOrigins] = useState(
    String(widgetRow?.config?.allowed_origins ?? ""),
  );
  const [widgetEnabled, setWidgetEnabled] = useState(Boolean(widgetRow?.enabled));
  const [siteKey, setSiteKey] = useState(
    typeof widgetRow?.config?.site_key === "string"
      ? widgetRow.config.site_key
      : "",
  );
  const [saveNotice, setSaveNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savingWidget, startSaveTransition] = useTransition();
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  useEffect(() => {
    sandboxEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [sandboxTurns, sandboxSending]);

  // Load persisted multi-turn conversation history and draft memory whenever channel or sessionKey changes
  useEffect(() => {
    let active = true;
    const scopedKey = `${sandboxChannel.toLowerCase()}:${sessionKey}`;
    void (async () => {
      try {
        const res = await fetch(
          `/api/support/chat?channel=${encodeURIComponent(sandboxChannel)}&sessionKey=${encodeURIComponent(scopedKey)}`,
          { cache: "no-store" },
        );
        if (!res.ok || !active) return;
        const data = (await res.json()) as {
          activeReference?: string | null;
          draft?: Record<string, unknown> | null;
          turns?: SandboxTurn[];
        };
        if (!active) return;
        if (Array.isArray(data.turns)) {
          setSandboxTurns(data.turns);
        }
        setSandboxDraft(data.draft ?? null);
        if (data.activeReference) {
          setCreatedShipmentRef(data.activeReference);
        }
      } catch {
        // Non-fatal history load error
      }
    })();
    return () => {
      active = false;
    };
  }, [sandboxChannel, sessionKey]);

  function startNewSandboxConversation() {
    const nextKey = `hub-sandbox:${Math.random().toString(36).slice(2, 10)}`;
    try {
      window.localStorage.setItem("logisops_hub_sandbox_session_v1", nextKey);
    } catch {
      // Ignore storage error
    }
    setSessionKey(nextKey);
    setSandboxTurns([]);
    setSandboxDraft(null);
    setCreatedShipmentRef(null);
    setCreatedOrderRef(null);
    setSandboxRef("");
    setSandboxError(null);
  }

  const filteredThreads =
    channelFilter === "ALL"
      ? threads
      : threads.filter((t) => normalizeChannelFilter(t.channel) === channelFilter);

  const escalated = filteredThreads.filter((t) => t.escalated_at);
  const drafting = filteredThreads.filter((t) => !t.escalated_at && t.draft);
  const active = filteredThreads.filter((t) => !t.escalated_at && !t.draft);

  async function sendSandboxMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || sandboxSending) return;
    setSandboxInput("");
    setSandboxError(null);
    setSandboxTurns((prev) => [
      ...prev,
      { role: "customer", text: trimmed, at: new Date().toISOString() },
    ]);
    setSandboxSending(true);

    const scopedKey = `${sandboxChannel.toLowerCase()}:${sessionKey}`;

    try {
      const res = await fetch("/api/support/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          channel: sandboxChannel,
          message: trimmed,
          reference: sandboxRef.trim() || undefined,
          sessionKey: scopedKey,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        reference?: string | null;
        orderReference?: string | null;
        autonomousStarted?: boolean;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setSandboxError(data.error ?? "Unable to send test message.");
        return;
      }

      if (data.reply) {
        setSandboxTurns((prev) => [
          ...prev,
          { role: "agent", text: data.reply!, at: new Date().toISOString() },
        ]);
      }
      if (data.reference) {
        setSandboxRef(data.reference);
        setCreatedShipmentRef(data.reference);
      }
      if (data.orderReference) {
        setCreatedOrderRef(data.orderReference);
        setSandboxDraft(null);
      } else {
        // Refresh draft memory snapshot so the operator sees remembered multi-turn slots
        try {
          const histRes = await fetch(
            `/api/support/chat?channel=${encodeURIComponent(sandboxChannel)}&sessionKey=${encodeURIComponent(scopedKey)}`,
            { cache: "no-store" },
          );
          if (histRes.ok) {
            const histData = (await histRes.json()) as {
              draft?: Record<string, unknown> | null;
            };
            setSandboxDraft(histData.draft ?? null);
          }
        } catch {
          // Non-fatal
        }
      }
      if (data.autonomousStarted || data.orderReference || data.reference) {
        router.refresh();
      }
    } catch {
      setSandboxError("Network error reaching your customer bot sandbox.");
    } finally {
      setSandboxSending(false);
    }
  }

  function handleSaveWidget(e: React.FormEvent) {
    e.preventDefault();
    setSaveNotice(null);
    startSaveTransition(async () => {
      const result = await saveCustomerWidgetConfigAction({
        botName,
        welcomeMessage,
        escalationEmail,
        allowedOrigins,
        enabled: widgetEnabled,
      });
      setSaveNotice({ ok: result.ok, message: result.message });
      if (result.ok && result.siteKey) {
        setSiteKey(result.siteKey);
        router.refresh();
      }
    });
  }

  const embedSnippet = siteKey
    ? `<script\n  src="${origin}/widget.js"\n  data-site-key="${siteKey}"\n  defer\n></script>`
    : "";

  async function copySnippet() {
    if (!embedSnippet) return;
    try {
      await navigator.clipboard.writeText(embedSnippet);
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  function jumpToSandbox(ch: SandboxChannel) {
    setSandboxChannel(ch);
    setActiveTab("sandbox");
  }

  return (
    <div className="hub-wrap">
      <div className="hub-distinction-banner">
        <div className="hub-distinction-item">
          <Bot size={16} strokeWidth={2} aria-hidden="true" />
          <div>
            <strong>Customer Support Hub · Serves your end-customers</strong>
            <p>
              Operate, test, and deploy the AI bots embedded on your website,
              WhatsApp Business number, and Telegram bot for{" "}
              <span className="font-semibold">{orgName}</span> shippers.
            </p>
          </div>
        </div>
        <div className="hub-distinction-divider" aria-hidden="true" />
        <div className="hub-distinction-item is-muted">
          <LifeBuoy size={16} strokeWidth={2} aria-hidden="true" />
          <div>
            <strong>Need help using LogisOps itself?</strong>
            <p>
              Use the floating <strong>LogisOps Help</strong> button in the
              bottom-right corner to ask platform questions or escalate to the
              LogisOps team.
            </p>
          </div>
        </div>
      </div>

      <div className="hub-tab-row" role="tablist" aria-label="Customer Support Hub views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "inbox"}
          className="hub-tab-btn"
          onClick={() => setActiveTab("inbox")}
        >
          <Inbox size={15} strokeWidth={1.85} aria-hidden="true" />
          <span>Inbox &amp; Escalations</span>
          <span className="hub-tab-count font-mono">{threads.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "sandbox"}
          className="hub-tab-btn"
          onClick={() => setActiveTab("sandbox")}
        >
          <MessageSquare size={15} strokeWidth={1.85} aria-hidden="true" />
          <span>Customer Bot Sandbox</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "deploy"}
          className="hub-tab-btn"
          onClick={() => setActiveTab("deploy")}
        >
          <Code2 size={15} strokeWidth={1.85} aria-hidden="true" />
          <span>Deploy &amp; Bot Config</span>
        </button>
      </div>

      {activeTab === "inbox" ? (
        <div className="hub-section" role="tabpanel" aria-label="Inbox and escalations">
          <div className="filters" role="group" aria-label="Filter by customer channel">
            {(
              [
                ["ALL", "All channels", threads.length],
                [
                  "WIDGET",
                  "Website chat",
                  threads.filter((t) => normalizeChannelFilter(t.channel) === "WIDGET").length,
                ],
                [
                  "WHATSAPP",
                  "WhatsApp",
                  threads.filter((t) => normalizeChannelFilter(t.channel) === "WHATSAPP").length,
                ],
                [
                  "TELEGRAM",
                  "Telegram",
                  threads.filter((t) => normalizeChannelFilter(t.channel) === "TELEGRAM").length,
                ],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                data-active={channelFilter === key}
                onClick={() => setChannelFilter(key)}
              >
                <span>{label}</span>
                <span className="filter-count">{count}</span>
              </button>
            ))}
          </div>

          {escalated.length > 0 ? (
            <Panel title="Escalated by your customer bot" hint="needs an operator reply" flush>
              <div
                className="scroller"
                tabIndex={0}
                role="region"
                aria-label="Escalated customer threads"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Customer</th>
                      <th scope="col">Channel</th>
                      <th scope="col">Shipment</th>
                      <th scope="col">Reason</th>
                      <th scope="col">Escalated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {escalated.map((t) => (
                      <tr key={t.id}>
                        <td>{t.display_name ?? t.external_id}</td>
                        <td>
                          <Pill state={t.channel} />
                        </td>
                        <td className="ref">
                          <ShipmentLink reference={t.reference} />
                        </td>
                        <td className="text-crit">{t.escalation_reason}</td>
                        <td className="num text-faint">{relative(t.escalated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}

          {drafting.length > 0 ? (
            <Panel
              title="Bookings in progress"
              hint="your customer bot is collecting order fields"
              flush
            >
              <div
                className="scroller"
                tabIndex={0}
                role="region"
                aria-label="Customer bookings in progress"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Customer</th>
                      <th scope="col">Channel</th>
                      <th scope="col">Collected so far</th>
                      <th scope="col">Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {drafting.map((t) => (
                      <tr key={t.id}>
                        <td>{t.display_name ?? t.external_id}</td>
                        <td>
                          <Pill state={t.channel} />
                        </td>
                        <td className="num text-xs">{draftSummary(t.draft)}</td>
                        <td className="num text-faint">{relative(t.last_seen_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}

          <Panel title="Customer conversations" hint={`${active.length} active`} flush>
            {active.length === 0 ? (
              <div className="empty">
                <span className="empty-icon" aria-hidden="true">
                  <MessageSquare size={18} strokeWidth={1.75} />
                </span>
                <strong>No customer conversations in this view yet</strong>
                <span className="empty-hint">
                  Messages from your Website Chat widget, WhatsApp Business bot,
                  and Telegram bot appear here automatically. Test a live thread
                  now in the sandbox or finish deploying a channel.
                </span>
                <div className="hub-empty-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setActiveTab("sandbox")}
                  >
                    Open Customer Bot Sandbox
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setActiveTab("deploy")}
                  >
                    Deploy &amp; Bot Config
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="scroller"
                tabIndex={0}
                role="region"
                aria-label="Active customer conversations"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Customer</th>
                      <th scope="col">Channel</th>
                      <th scope="col">Shipment</th>
                      <th scope="col">Messages</th>
                      <th scope="col">Last exchange</th>
                      <th scope="col">When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {active.map((t) => (
                      <tr key={t.id}>
                        <td>{t.display_name ?? t.external_id}</td>
                        <td>
                          <Pill state={t.channel} />
                        </td>
                        <td className="ref">
                          <ShipmentLink reference={t.reference} />
                        </td>
                        <td className="num">{t.messages}</td>
                        <td className="text-xs" style={{ maxWidth: 340 }}>
                          <span className="text-faint">
                            {t.last_direction === "INBOUND" ? "customer: " : "bot: "}
                          </span>
                          {t.last_message?.slice(0, 90)}
                        </td>
                        <td className="num text-faint">{relative(t.last_seen_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Delegated fulfillment steps"
            hint="orders & exceptions triggered by your customer bots"
            flush
          >
            {actions.length === 0 ? (
              <Empty
                message="Nothing delegated yet"
                hint="When customers book orders, request reroutes, or escalate through your bots, the background steps appear here."
              />
            ) : (
              <div
                className="scroller"
                tabIndex={0}
                role="region"
                aria-label="Delegated customer bot steps"
              >
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Step</th>
                      <th scope="col">State</th>
                      <th scope="col">Shipment</th>
                      <th scope="col">When</th>
                      <th scope="col">Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {actions.map((a, i) => (
                      <tr key={`${a.kind}-${i}`}>
                        <td className="num">{a.kind}</td>
                        <td>
                          <Pill state={a.state} />
                        </td>
                        <td className="ref">
                          <ShipmentLink reference={a.reference} />
                        </td>
                        <td className="num text-faint">{relative(a.created_at)}</td>
                        <td className="text-crit text-xs">{a.last_error?.slice(0, 70)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      ) : null}

      {activeTab === "sandbox" ? (
        <div className="hub-sandbox-grid" role="tabpanel" aria-label="Customer bot sandbox">
          <Panel
            title="Test your customer-facing AI bot"
            hint={`simulating ${orgName} end-customer channels`}
          >
            <div className="support-bot-brand-bar" style={{ marginBottom: "0.75rem" }}>
              <span className="brand-mark brand-mark-logo" aria-hidden="true">
                <Image
                  src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
                  alt="LogisOps"
                  width={34}
                  height={28}
                  className="brand-mark-img"
                  referrerPolicy="no-referrer"
                />
              </span>
              <div className="support-bot-brand-copy">
                <strong>{botName.trim() || `${orgName} Customer Support Bot`}</strong>
                <span>Powered by LogisOps · Omnichannel customer assistant</span>
              </div>
            </div>
            <div className="hub-sandbox-controls">
              <div className="support-channel-bar" role="group" aria-label="Simulated customer channel">
                <span className="support-channel-label">Simulate channel</span>
                {(
                  [
                    ["WEBSITE_CHAT", "Website chat"],
                    ["WHATSAPP", "WhatsApp"],
                    ["TELEGRAM", "Telegram"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className="support-channel-btn"
                    aria-pressed={sandboxChannel === key}
                    onClick={() => setSandboxChannel(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                className="support-ref-input"
                value={sandboxRef}
                onChange={(e) => setSandboxRef(e.target.value)}
                placeholder="Optional shipment reference (e.g. LG-10421)"
                aria-label="Optional shipment reference for customer simulation"
              />
              {sandboxTurns.length > 0 ? (
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={startNewSandboxConversation}
                  title="Reset session memory and start a new conversation"
                >
                  New conversation
                </button>
              ) : null}
            </div>

            {sandboxDraft && draftSummary(sandboxDraft) ? (
              <div className="hub-sandbox-handoff" role="status">
                <span>
                  <strong>Bot Conversation Memory:</strong> {draftSummary(sandboxDraft)}
                </span>
              </div>
            ) : null}

            <div className="hub-sandbox-log">
              {sandboxTurns.length === 0 ? (
                <div className="support-empty">
                  <p>
                    Send a message as one of <strong>{orgName}&apos;s</strong>{" "}
                    customers to verify how your bot replies on{" "}
                    <strong>
                      {sandboxChannel === "WEBSITE_CHAT"
                        ? "Website Chat"
                        : sandboxChannel === "WHATSAPP"
                          ? "WhatsApp"
                          : "Telegram"}
                    </strong>
                    . The bot remembers multi-turn context across messages and
                    hands confirmed bookings directly to your Orchestrator Agent.
                  </p>
                  <div className="support-quick-prompts">
                    {SANDBOX_PROMPTS[sandboxChannel].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => void sendSandboxMessage(sample)}
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                sandboxTurns.map((turn, idx) => (
                  <div key={idx} className="bubble" data-role={turn.role}>
                    {turn.text}
                  </div>
                ))
              )}
              {sandboxSending ? (
                <div className="bubble" data-role="agent" data-waiting="true">
                  Customer bot replying…
                </div>
              ) : null}
              <div ref={sandboxEndRef} />
            </div>

            {sandboxError ? (
              <p className="help-inline-error" role="alert">
                {sandboxError}
              </p>
            ) : null}

            {createdShipmentRef || createdOrderRef ? (
              <div className="hub-sandbox-handoff">
                <span>
                  Orchestrator Handoff Complete
                  {createdOrderRef ? ` · Order ${createdOrderRef}` : ""}
                  {createdShipmentRef ? ` · Shipment ${createdShipmentRef}` : ""}
                </span>
                <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                  {createdOrderRef ? (
                    <Link href="/orders" className="hub-inline-link">
                      View in Orders
                    </Link>
                  ) : null}
                  {createdShipmentRef ? (
                    <Link
                      href={`/shipments/${encodeURIComponent(createdShipmentRef)}`}
                      className="hub-inline-link"
                    >
                      Open shipment
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}

            <form
              className="hub-sandbox-form"
              onSubmit={(e) => {
                e.preventDefault();
                void sendSandboxMessage(sandboxInput);
              }}
            >
              <label htmlFor="hub-sandbox-input" className="visually-hidden">
                Simulate an end-customer message
              </label>
              <input
                id="hub-sandbox-input"
                value={sandboxInput}
                onChange={(e) => setSandboxInput(e.target.value)}
                placeholder="Type as one of your shipping customers…"
                maxLength={1500}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={sandboxSending || !sandboxInput.trim()}
              >
                <Send size={14} strokeWidth={2} aria-hidden="true" />
                <span>Send</span>
              </button>
            </form>
          </Panel>

          <Panel title="Customer privacy & safety guardrails" hint="allowlisted replies">
            <div className="hub-guardrails">
              <div className="hub-guardrail-row">
                <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>Strict workspace isolation</strong>
                  <p>
                    Each deployed widget, WhatsApp number, and Telegram bot only
                    reads shipments belonging to {orgName}.
                  </p>
                </div>
              </div>
              <div className="hub-guardrail-row">
                <Bot size={16} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>Zero margin or carrier buy-rate leakage</strong>
                  <p>
                    Customer replies use an allowlisted view — carrier quotes,
                    scoring weights, and internal margins are excluded.
                  </p>
                </div>
              </div>
              <div className="hub-guardrail-row">
                <ExternalLink size={16} strokeWidth={2} aria-hidden="true" />
                <div>
                  <strong>Shareable self-service portal</strong>
                  <p>
                    Preview your customer lookup experience anytime in{" "}
                    <Link href="/track" className="hub-inline-link">
                      Customer Portal Preview
                    </Link>
                    .
                  </p>
                </div>
              </div>
            </div>
          </Panel>
        </div>
      ) : null}

      {activeTab === "deploy" ? (
        <div className="hub-deploy-stack" role="tabpanel" aria-label="Deploy and configure customer bots">
          <div className="hub-deploy-grid">
            <Panel
              title="Website Chat Widget"
              hint={channelStatusLabel(widgetRow)}
            >
              <form className="hub-widget-form" onSubmit={handleSaveWidget}>
                <label>
                  <span>Widget display name</span>
                  <input
                    value={botName}
                    onChange={(e) => setBotName(e.target.value)}
                    placeholder={`${orgName} Support`}
                    disabled={!canAdmin || savingWidget}
                    maxLength={80}
                  />
                </label>

                <label>
                  <span>Welcome greeting shown to your customers</span>
                  <textarea
                    rows={2}
                    value={welcomeMessage}
                    onChange={(e) => setWelcomeMessage(e.target.value)}
                    disabled={!canAdmin || savingWidget}
                    maxLength={280}
                  />
                </label>

                <label>
                  <span>Customer escalation email (optional)</span>
                  <input
                    type="email"
                    value={escalationEmail}
                    onChange={(e) => setEscalationEmail(e.target.value)}
                    placeholder="ops@yourcompany.com"
                    disabled={!canAdmin || savingWidget}
                    maxLength={160}
                  />
                </label>

                <label>
                  <span>Allowed website origins</span>
                  <input
                    value={allowedOrigins}
                    onChange={(e) => setAllowedOrigins(e.target.value)}
                    placeholder="https://yourcompany.com, https://shop.yourcompany.com"
                    disabled={!canAdmin || savingWidget}
                  />
                  <em>Comma-separated origins permitted to load your embeddable chat widget.</em>
                </label>

                <label className="hub-toggle-row">
                  <input
                    type="checkbox"
                    checked={widgetEnabled}
                    onChange={(e) => setWidgetEnabled(e.target.checked)}
                    disabled={!canAdmin || savingWidget}
                  />
                  <span>Enable live Website Chat widget for your site</span>
                </label>

                {saveNotice ? (
                  <p
                    className={
                      saveNotice.ok ? "hub-inline-ok" : "help-inline-error"
                    }
                    role="status"
                  >
                    {saveNotice.message}
                  </p>
                ) : null}

                <div className="hub-form-actions">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!canAdmin || savingWidget}
                  >
                    {savingWidget
                      ? "Saving…"
                      : siteKey
                        ? "Save widget config"
                        : "Save & generate embed key"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => jumpToSandbox("WEBSITE_CHAT")}
                  >
                    Test in Sandbox
                  </button>
                </div>
                {!canAdmin ? (
                  <p className="prose-note">
                    Workspace administrator permissions are required to update
                    customer bot deployment settings.
                  </p>
                ) : null}
              </form>
            </Panel>

            <Panel title="Live customer widget preview & embed snippet" hint="for your website">
              <div className="hub-preview-card" aria-label="Embedded website chat widget preview">
                <div className="hub-preview-head">
                  <span className="hub-preview-dot" aria-hidden="true" />
                  <div>
                    <strong>{botName.trim() || `${orgName} Support`}</strong>
                    <span>Customer shipment &amp; order assistant</span>
                  </div>
                </div>
                <div className="hub-preview-body">
                  <div className="hub-preview-bubble">
                    {welcomeMessage.trim() ||
                      "Ask about your shipment status, book a new order, or request a route update."}
                  </div>
                </div>
                <div className="hub-preview-input">
                  <span>Enter tracking ref or describe a shipment…</span>
                </div>
              </div>

              <div className="hub-snippet-block">
                <div className="hub-snippet-head">
                  <span>
                    Paste before <code>&lt;/body&gt;</code> on your customer website
                  </span>
                  {embedSnippet ? (
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => void copySnippet()}
                    >
                      {copiedSnippet ? (
                        <>
                          <Check size={12} aria-hidden="true" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" /> Copy snippet
                        </>
                      )}
                    </button>
                  ) : null}
                </div>
                {embedSnippet ? (
                  <pre className="json">{embedSnippet}</pre>
                ) : (
                  <p className="prose">
                    Save your Website Chat configuration to generate a unique{" "}
                    <code>data-site-key</code> and embed snippet for {orgName}.
                  </p>
                )}
              </div>
            </Panel>
          </div>

          <div className="grid-2">
            <section className="channel" data-state={whatsappRow?.state ?? "UNCONFIGURED"}>
              <header>
                <div>
                  <MessageCircle size={16} strokeWidth={2} aria-hidden="true" />
                  <h3>WhatsApp Business Bot</h3>
                  <Pill state={channelStatusLabel(whatsappRow)} />
                </div>
              </header>
              <p className="blurb">
                Connect your Meta Cloud API phone number so your customers can
                message your business on WhatsApp to track freight, book orders,
                and receive milestone alerts.
              </p>
              <dl className="connected-facts">
                <div>
                  <dt>Webhook endpoint</dt>
                  <dd className="font-mono">{`${origin}/api/webhooks/whatsapp`}</dd>
                </div>
                <div>
                  <dt>Last inbound</dt>
                  <dd>
                    {whatsappRow?.last_inbound_at
                      ? relative(whatsappRow.last_inbound_at)
                      : "none yet"}
                  </dd>
                </div>
              </dl>
              <div className="hub-form-actions">
                <Link href="/settings" className="btn btn-primary">
                  <Settings size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Configure credentials in Settings</span>
                </Link>
                <button
                  type="button"
                  className="btn"
                  onClick={() => jumpToSandbox("WHATSAPP")}
                >
                  Test in Sandbox
                </button>
              </div>
            </section>

            <section className="channel" data-state={telegramRow?.state ?? "UNCONFIGURED"}>
              <header>
                <div>
                  <Globe size={16} strokeWidth={2} aria-hidden="true" />
                  <h3>Telegram Bot</h3>
                  <Pill state={channelStatusLabel(telegramRow)} />
                </div>
              </header>
              <p className="blurb">
                Connect a @BotFather token to serve your shipping customers on
                Telegram with live shipment lookups, new order intake, and
                automatic operator escalations.
              </p>
              <dl className="connected-facts">
                <div>
                  <dt>Bot handle</dt>
                  <dd className="font-mono">
                    {telegramRow?.config?.username
                      ? `@${String(telegramRow.config.username)}`
                      : "Not connected"}
                  </dd>
                </div>
                <div>
                  <dt>Last inbound</dt>
                  <dd>
                    {telegramRow?.last_inbound_at
                      ? relative(telegramRow.last_inbound_at)
                      : "none yet"}
                  </dd>
                </div>
              </dl>
              <div className="hub-form-actions">
                <Link href="/settings" className="btn btn-primary">
                  <Settings size={14} strokeWidth={2} aria-hidden="true" />
                  <span>Configure token in Settings</span>
                </Link>
                <button
                  type="button"
                  className="btn"
                  onClick={() => jumpToSandbox("TELEGRAM")}
                >
                  Test in Sandbox
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
