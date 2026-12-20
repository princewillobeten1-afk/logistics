"use client";

import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowRight,
  Check,
  Copy,
  Mail,
  Send,
  Ticket,
  UserRound,
  X,
} from "lucide-react";

type EscalationCategory =
  | "SETUP"
  | "BILLING"
  | "BUG"
  | "INTEGRATION"
  | "ACCOUNT"
  | "GENERAL";

type EscalationPriority = "NORMAL" | "URGENT";

interface PlatformTicket {
  id: string;
  ticketRef: string;
  status: string;
  category: EscalationCategory;
  priority: EscalationPriority;
  contactName: string | null;
  contactEmail: string;
  orgName: string | null;
  pagePath: string;
  summary: string;
  createdAt: string;
}

interface HumanSupportMeta {
  email: string;
  responseWindow: string;
}

interface HelpTurn {
  role: "user" | "agent";
  text: string;
  at: string;
  suggestedRoute?: string | null;
  suggestedLabel?: string | null;
  shouldEscalate?: boolean;
  escalationCategory?: EscalationCategory;
  escalationSummary?: string | null;
  escalatedTicket?: PlatformTicket | null;
  humanSupport?: HumanSupportMeta | null;
}

interface CreatedTicketState {
  ticket: PlatformTicket;
  humanEmail: string;
  responseWindow: string;
}

export interface LogisOpsHelpUser {
  name: string | null;
  email: string;
  orgName: string;
  role: string;
}

const CATEGORIES: { value: EscalationCategory; label: string }[] = [
  { value: "SETUP", label: "Workspace & onboarding" },
  { value: "INTEGRATION", label: "Channels, WhatsApp & Telegram" },
  { value: "BILLING", label: "Billing & plan" },
  { value: "ACCOUNT", label: "Account & permissions" },
  { value: "BUG", label: "Bug or technical issue" },
  { value: "GENERAL", label: "General question" },
];

function starterPromptsFor(signedIn: boolean, pathname: string): string[] {
  if (!signedIn) {
    return [
      "How do I set up a LogisOps workspace for my logistics team?",
      "How do WhatsApp, Telegram, and Website Chat bots work for my customers?",
      "How does carrier scoring and approval routing work?",
    ];
  }
  if (pathname.startsWith("/support") || pathname.startsWith("/settings")) {
    return [
      "How do I embed the Website Chat widget on my company website?",
      "What is the difference between LogisOps Help and Customer Support Hub?",
      "How do I connect a WhatsApp Business or Telegram bot for my customers?",
    ];
  }
  if (pathname.startsWith("/customers") || pathname.startsWith("/profile")) {
    return [
      "How do I update customer SLAs and payment terms safely?",
      "Where do I invite teammates and set admin permissions?",
      "How do I edit my operator and company profile?",
    ];
  }
  return [
    "Where do I manage the bots that talk to my own customers?",
    "How do carrier scoring and spend approval thresholds work?",
    "How do I set up warehouses, carriers, and fleet units?",
  ];
}

function buildMailtoHref(ticket: PlatformTicket, humanEmail: string): string {
  return `mailto:${humanEmail}?subject=${encodeURIComponent(
    `[${ticket.ticketRef}] LogisOps Support (${ticket.category})`,
  )}&body=${encodeURIComponent(
    [
      `Ticket ID: ${ticket.ticketRef}`,
      `Workspace: ${ticket.orgName ?? "Public visitor"}`,
      `Page: ${ticket.pagePath}`,
      `Priority: ${ticket.priority}`,
      "",
      "Summary:",
      ticket.summary,
    ].join("\n"),
  )}`;
}

export function LogisOpsHelpWidget({
  user = null,
}: {
  user?: LogisOpsHelpUser | null;
}) {
  const pathname = usePathname() || "/";
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "escalate" | "ticket_created">("chat");
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<HelpTurn[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackEscalate, setFallbackEscalate] = useState<{
    category: EscalationCategory;
    summary: string;
  } | null>(null);

  // Escalation contact form state (only opened when AI escalates & needs visitor email)
  const [contactName, setContactName] = useState(user?.name ?? "");
  const [contactEmail, setContactEmail] = useState(user?.email ?? "");
  const [category, setCategory] = useState<EscalationCategory>("GENERAL");
  const [priority, setPriority] = useState<EscalationPriority>("NORMAL");
  const [summary, setSummary] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedTicketState | null>(null);

  // Recent tickets for signed-in users (shown only if escalations already exist)
  const [recentTickets, setRecentTickets] = useState<PlatformTicket[]>([]);
  const [showTickets, setShowTickets] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const logEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setContactName((prev) => prev || user?.name || "");
    setContactEmail((prev) => prev || user?.email || "");
  }, [user?.name, user?.email]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns, sending, open, view]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("logisops:open-copilot", onOpen);
    return () => window.removeEventListener("logisops:open-copilot", onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/platform-help", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          authenticated?: boolean;
          tickets?: PlatformTicket[];
        };
        if (!cancelled && Array.isArray(data.tickets)) {
          setRecentTickets(data.tickets);
        }
      } catch {
        // Non-blocking ticket history refresh
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, user]);

  function openEscalationForm(prefill?: {
    category?: EscalationCategory;
    summary?: string | null;
  }) {
    setTicketError(null);
    if (prefill?.category) {
      setCategory(prefill.category);
    }
    const lastUserMessage = [...turns]
      .reverse()
      .find((t) => t.role === "user")?.text;
    const defaultSummary =
      prefill?.summary?.trim() ||
      summary.trim() ||
      lastUserMessage ||
      "";
    if (defaultSummary) {
      setSummary(defaultSummary);
    }
    setView("escalate");
  }

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    setInput("");
    setError(null);
    setFallbackEscalate(null);

    const nextUserTurn: HelpTurn = {
      role: "user",
      text: trimmed,
      at: new Date().toISOString(),
    };
    const historySnapshot = turns.slice(-8).map((t) => ({
      role: t.role,
      text: t.text,
    }));

    setTurns((prev) => [...prev, nextUserTurn]);
    setSending(true);

    try {
      const res = await fetch("/api/platform-help", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          message: trimmed,
          pathname,
          history: historySnapshot,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        reply?: string;
        suggestedRoute?: string | null;
        suggestedLabel?: string | null;
        shouldEscalate?: boolean;
        escalationCategory?: EscalationCategory;
        escalationSummary?: string | null;
        escalatedTicket?: PlatformTicket | null;
        humanSupport?: HumanSupportMeta | null;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setError(
          data.error ??
            "LogisOps Help is temporarily unavailable right now.",
        );
        if (data.shouldEscalate) {
          setFallbackEscalate({
            category: data.escalationCategory ?? "GENERAL",
            summary: data.escalationSummary ?? trimmed.slice(0, 400),
          });
        }
        return;
      }

      if (data.escalatedTicket) {
        setRecentTickets((prev) => [data.escalatedTicket!, ...prev.slice(0, 7)]);
      }

      setTurns((prev) => [
        ...prev,
        {
          role: "agent",
          text: data.reply ?? "How else can I help you with LogisOps?",
          at: new Date().toISOString(),
          suggestedRoute: data.suggestedRoute ?? null,
          suggestedLabel: data.suggestedLabel ?? null,
          shouldEscalate: Boolean(data.shouldEscalate),
          escalationCategory: data.escalationCategory ?? "GENERAL",
          escalationSummary: data.escalationSummary ?? trimmed.slice(0, 400),
          escalatedTicket: data.escalatedTicket ?? null,
          humanSupport: data.humanSupport ?? null,
        },
      ]);
    } catch {
      setError("Network error reaching LogisOps Help. Please try again.");
      setFallbackEscalate({
        category: "GENERAL",
        summary: trimmed.slice(0, 400),
      });
    } finally {
      setSending(false);
    }
  }

  async function submitEscalation(e: React.FormEvent) {
    e.preventDefault();
    if (submittingTicket) return;
    setTicketError(null);
    setSubmittingTicket(true);

    try {
      const res = await fetch("/api/platform-help/escalate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          contactName: contactName.trim() || undefined,
          contactEmail: contactEmail.trim(),
          category,
          priority,
          summary: summary.trim(),
          pagePath: pathname,
          transcript: turns.slice(-10).map((t) => ({
            role: t.role,
            text: t.text,
            at: t.at,
          })),
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        ticket?: PlatformTicket;
        humanSupport?: HumanSupportMeta;
        error?: string;
      };

      if (!res.ok || !data.ok || !data.ticket) {
        setTicketError(
          data.error ?? "Could not complete the handoff. Please check your email and summary.",
        );
        return;
      }

      setCreated({
        ticket: data.ticket,
        humanEmail: data.humanSupport?.email ?? "support@logisops.com",
        responseWindow:
          data.humanSupport?.responseWindow ?? "Same business day · LogisOps support team",
      });
      setRecentTickets((prev) => [data.ticket!, ...prev.slice(0, 7)]);
      setView("ticket_created");
    } catch {
      setTicketError("Network error while escalating. Please try again.");
    } finally {
      setSubmittingTicket(false);
    }
  }

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Clipboard blocked in sandboxed iframe
    }
  }

  const starters = starterPromptsFor(Boolean(user), pathname);

  return (
    <>
      {!open && !user ? (
        <button
          type="button"
          className="help-launcher"
          onClick={() => setOpen(true)}
          aria-label="Open LogisOps Help platform support"
        >
          <span className="help-launcher-logo" aria-hidden="true">
            <Image
              src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
              alt=""
              width={24}
              height={20}
              className="brand-mark-img"
              referrerPolicy="no-referrer"
            />
          </span>
          <span>LogisOps Help</span>
        </button>
      ) : null}

      <AnimatePresence>
        {open ? (
          <motion.section
            className="help-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="LogisOps Help — Platform support"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
          >
            <header className="help-drawer-head">
              <div className="help-drawer-title">
                <span className="help-drawer-badge" aria-hidden="true">
                  <Image
                    src="/assets/aistudio/CF109B98-EA50-453C-9C0A-55C737153CD4_355067db.png"
                    alt="LogisOps"
                    width={30}
                    height={25}
                    className="brand-mark-img"
                    referrerPolicy="no-referrer"
                  />
                </span>
                <div>
                  <strong>LogisOps AI Copilot</strong>
                  <span>Operations &amp; support assistant</span>
                </div>
              </div>
              <div className="help-drawer-head-actions">
                {view !== "chat" ? (
                  <button
                    type="button"
                    className="help-escalate-trigger"
                    onClick={() => setView("chat")}
                  >
                    <span>Back to chat</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="help-drawer-close"
                  aria-label="Close LogisOps Help"
                  onClick={() => setOpen(false)}
                >
                  <X size={16} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </header>

            <div className="help-scope-bar">
              <span>
                Managing bots that serve <strong>your own customers</strong>?
              </span>
              {user ? (
                <button
                  type="button"
                  className="help-scope-link"
                  onClick={() => {
                    setOpen(false);
                    router.push("/support");
                  }}
                >
                  Customer Support Hub
                  <ArrowRight size={12} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : (
                <span className="help-scope-note">
                  Available in Customer Support Hub after sign-in
                </span>
              )}
            </div>

            {view === "chat" ? (
              <>
                {recentTickets.length > 0 ? (
                  <div className="help-tickets-strip">
                    <button
                      type="button"
                      className="help-tickets-toggle"
                      aria-expanded={showTickets}
                      onClick={() => setShowTickets((prev) => !prev)}
                    >
                      <Ticket size={13} strokeWidth={2} aria-hidden="true" />
                      <span>
                        {recentTickets.length} open{" "}
                        {recentTickets.length === 1 ? "escalation" : "escalations"}
                      </span>
                    </button>
                    {showTickets ? (
                      <ul className="help-tickets-list">
                        {recentTickets.slice(0, 4).map((t) => (
                          <li key={t.id}>
                            <span className="font-mono">{t.ticketRef}</span>
                            <span className="help-ticket-meta">
                              {t.category} · {t.status}
                            </span>
                            <p>{t.summary.slice(0, 90)}</p>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}

                <div className="help-drawer-log">
                  {turns.length === 0 ? (
                    <div className="help-empty">
                      <p>
                        Ask anything about using LogisOps — workspace setup,
                        order dispatch, carrier policies, team roles, or
                        connecting your customer-facing bots.
                      </p>
                      <div className="help-quick-prompts">
                        {starters.map((prompt) => (
                          <button
                            key={prompt}
                            type="button"
                            onClick={() => void sendMessage(prompt)}
                          >
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    turns.map((turn, idx) => (
                      <div key={idx} className="help-turn" data-role={turn.role}>
                        <div
                          className="bubble"
                          data-role={turn.role === "user" ? "customer" : "agent"}
                        >
                          {turn.text}
                        </div>

                        {turn.role === "agent" && turn.escalatedTicket ? (
                          <div className="help-inline-ticket" role="status">
                            <div className="help-inline-ticket-top">
                              <span className="help-inline-ticket-badge">
                                Escalated to human agent
                              </span>
                              <span className="font-mono help-inline-ticket-ref">
                                {turn.escalatedTicket.ticketRef}
                              </span>
                            </div>
                            <p className="help-inline-ticket-meta">
                              {turn.humanSupport?.responseWindow ??
                                "Same business day · LogisOps support team"}{" "}
                              · Follow-up to{" "}
                              <span className="font-mono">
                                {turn.escalatedTicket.contactEmail}
                              </span>
                            </p>
                            <div className="help-turn-actions">
                              <a
                                href={buildMailtoHref(
                                  turn.escalatedTicket,
                                  turn.humanSupport?.email ?? "support@logisops.com",
                                )}
                                className="help-turn-action-btn"
                              >
                                <Mail size={12} strokeWidth={2} aria-hidden="true" />
                                <span>Email human team</span>
                              </a>
                              <button
                                type="button"
                                className="help-copy-btn"
                                onClick={() =>
                                  void copyText(
                                    `turn-${idx}`,
                                    turn.escalatedTicket!.ticketRef,
                                  )
                                }
                              >
                                {copiedKey === `turn-${idx}` ? (
                                  <Check size={12} aria-hidden="true" />
                                ) : (
                                  <Copy size={12} aria-hidden="true" />
                                )}
                                <span>
                                  {copiedKey === `turn-${idx}` ? "Copied" : "Copy ID"}
                                </span>
                              </button>
                            </div>
                          </div>
                        ) : null}

                        {turn.role === "agent" &&
                        (turn.suggestedRoute ||
                          (turn.shouldEscalate && !turn.escalatedTicket)) ? (
                          <div className="help-turn-actions">
                            {turn.suggestedRoute ? (
                              <button
                                type="button"
                                className="help-turn-action-btn"
                                onClick={() => {
                                  const target = turn.suggestedRoute!;
                                  setOpen(false);
                                  router.push(target);
                                }}
                              >
                                <span>
                                  {turn.suggestedLabel || `Open ${turn.suggestedRoute}`}
                                </span>
                                <ArrowRight size={12} strokeWidth={2} aria-hidden="true" />
                              </button>
                            ) : null}
                            {turn.shouldEscalate && !turn.escalatedTicket ? (
                              <button
                                type="button"
                                className="help-turn-escalate-btn"
                                onClick={() =>
                                  openEscalationForm({
                                    category: turn.escalationCategory,
                                    summary: turn.escalationSummary,
                                  })
                                }
                              >
                                <UserRound size={12} strokeWidth={2} aria-hidden="true" />
                                <span>Confirm email for human handoff</span>
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}

                  {sending ? (
                    <div className="bubble" data-role="agent" data-waiting="true">
                      Checking LogisOps Help…
                    </div>
                  ) : null}
                  <div ref={logEndRef} />
                </div>

                {error ? (
                  <div className="help-drawer-error" role="alert">
                    <p>{error}</p>
                    {fallbackEscalate ? (
                      <button
                        type="button"
                        className="help-turn-escalate-btn"
                        onClick={() =>
                          openEscalationForm({
                            category: fallbackEscalate.category,
                            summary: fallbackEscalate.summary,
                          })
                        }
                      >
                        <UserRound size={12} strokeWidth={2} aria-hidden="true" />
                        <span>Continue to human support</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <form
                  className="help-drawer-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage(input);
                  }}
                >
                  <label htmlFor="logisops-help-input" className="visually-hidden">
                    Ask LogisOps Help
                  </label>
                  <input
                    id="logisops-help-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask a question about using LogisOps…"
                    maxLength={1500}
                  />
                  <button
                    type="submit"
                    disabled={sending || !input.trim()}
                    aria-label="Send platform help question"
                  >
                    <Send size={15} strokeWidth={2} aria-hidden="true" />
                  </button>
                </form>
              </>
            ) : null}

            {view === "escalate" ? (
              <form className="help-escalate-form" onSubmit={submitEscalation}>
                <div className="help-escalate-intro">
                  <UserRound size={15} strokeWidth={2} aria-hidden="true" />
                  <div>
                    <strong>Escalating to a human LogisOps agent</strong>
                    <p>
                      Confirm where our team should reply so we can attach your
                      conversation context and follow up directly.
                    </p>
                  </div>
                </div>

                <div className="help-field-grid">
                  <label>
                    <span>Your name</span>
                    <input
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      placeholder="Alex Rivera"
                      maxLength={120}
                    />
                  </label>
                  <label>
                    <span>Work email *</span>
                    <input
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="you@company.com"
                      maxLength={160}
                    />
                  </label>
                </div>

                <div className="help-field-grid">
                  <label>
                    <span>Topic</span>
                    <select
                      value={category}
                      onChange={(e) =>
                        setCategory(e.target.value as EscalationCategory)
                      }
                    >
                      {CATEGORIES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Priority</span>
                    <select
                      value={priority}
                      onChange={(e) =>
                        setPriority(e.target.value as EscalationPriority)
                      }
                    >
                      <option value="NORMAL">Normal (same business day)</option>
                      <option value="URGENT">Urgent (blocking operations)</option>
                    </select>
                  </label>
                </div>

                <label className="help-field-full">
                  <span>Summary for our team *</span>
                  <textarea
                    required
                    minLength={8}
                    rows={4}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="Confirm the details our team should look into…"
                    maxLength={2000}
                  />
                </label>

                {ticketError ? (
                  <p className="help-inline-error" role="alert">
                    {ticketError}
                  </p>
                ) : null}

                <div className="help-escalate-footer">
                  <span className="help-context-meta font-mono">
                    Page: {pathname}
                  </span>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={submittingTicket}
                  >
                    {submittingTicket ? "Escalating…" : "Send to human team"}
                  </button>
                </div>
              </form>
            ) : null}

            {view === "ticket_created" && created ? (
              <div className="help-ticket-confirm">
                <div className="help-ticket-head">
                  <span className="help-ticket-ok" aria-hidden="true">
                    <Check size={15} strokeWidth={2.5} />
                  </span>
                  <div>
                    <strong>Escalated to LogisOps human support</strong>
                    <span>{created.responseWindow}</span>
                  </div>
                </div>

                <dl className="help-ticket-facts">
                  <div>
                    <dt>Ticket ID</dt>
                    <dd className="font-mono">
                      <span>{created.ticket.ticketRef}</span>
                      <button
                        type="button"
                        className="help-copy-btn"
                        onClick={() =>
                          void copyText("created-id", created.ticket.ticketRef)
                        }
                      >
                        {copiedKey === "created-id" ? (
                          <Check size={12} aria-hidden="true" />
                        ) : (
                          <Copy size={12} aria-hidden="true" />
                        )}
                        <span>
                          {copiedKey === "created-id" ? "Copied" : "Copy ID"}
                        </span>
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>Topic &amp; priority</dt>
                    <dd>
                      {created.ticket.category} · {created.ticket.priority}
                    </dd>
                  </div>
                  <div>
                    <dt>Follow-up email</dt>
                    <dd className="font-mono">{created.ticket.contactEmail}</dd>
                  </div>
                  <div>
                    <dt>Summary handed over</dt>
                    <dd>{created.ticket.summary}</dd>
                  </div>
                </dl>

                <div className="help-ticket-actions">
                  <a
                    href={buildMailtoHref(created.ticket, created.humanEmail)}
                    className="btn btn-primary"
                  >
                    <Mail size={14} strokeWidth={2} aria-hidden="true" />
                    <span>Email human team</span>
                  </a>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      void copyText(
                        "created-summary",
                        `[${created.ticket.ticketRef}] (${created.ticket.category}/${created.ticket.priority}) ${created.ticket.summary}`,
                      )
                    }
                  >
                    {copiedKey === "created-summary" ? (
                      <Check size={14} strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Copy size={14} strokeWidth={2} aria-hidden="true" />
                    )}
                    <span>
                      {copiedKey === "created-summary"
                        ? "Summary copied"
                        : "Copy summary"}
                    </span>
                  </button>
                </div>
              </div>
            ) : null}
          </motion.section>
        ) : null}
      </AnimatePresence>
    </>
  );
}
