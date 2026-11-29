export interface OnboardingHighlight {
  label: string;
  detail: string;
}

export interface OnboardingSlide {
  id: string;
  kicker: string;
  title: string;
  description: string;
  highlights: OnboardingHighlight[];
  quickTip: string;
  primaryRoute: string;
  primaryCtaLabel: string;
}

export const ONBOARDING_PENDING_SESSION_KEY = "ct:onboarding:pending";

export function onboardingStorageKeys(userId: string): {
  seenKey: string;
  suppressKey: string;
} {
  const safeId = userId.trim() || "operator";
  return {
    seenKey: `ct:onboarding:seen:${safeId}`,
    suppressKey: `ct:onboarding:suppress:${safeId}`,
  };
}

export const ONBOARDING_SLIDES: OnboardingSlide[] = [
  {
    id: "command-center",
    kicker: "01 · Operations Overview",
    title: "Monitor your entire freight network from one floor",
    description:
      "Track active shipments, SLA alerts, 7-day CO₂e emissions, and carrier quote conversions across road, air, sea, and rail in real time.",
    highlights: [
      {
        label: "Live KPIs & Corridor Map",
        detail: "Spot stalled consignments, delayed ETAs, and active lanes at a glance.",
      },
      {
        label: "Triage Queue & Alerts",
        detail: "Jump directly from SLA warnings into the underlying shipment or exception.",
      },
      {
        label: "One-Click CSV Export",
        detail: "Pull filtered workspace shipment and milestone telemetry whenever needed.",
      },
    ],
    quickTip:
      "Start on Overview at shift handover to clear overdue milestones before new dispatches queue.",
    primaryRoute: "/",
    primaryCtaLabel: "Stay on Overview",
  },
  {
    id: "network-capacity",
    kicker: "02 · Network & Capacity Setup",
    title: "Register carriers, fleet units, and hubs before dispatching",
    description:
      "Populate carrier rate cards, in-house fleet availability, and warehouse dock capacities first so automated planning can score and assign loads.",
    highlights: [
      {
        label: "Carriers & Rate Cards (/carriers)",
        detail: "Maintain lane coverage, tariff baselines, transit speed, and OTIF reliability.",
      },
      {
        label: "Fleet & Drivers (/fleet)",
        detail: "Track vehicle readiness, payload capacity, driver rosters, and maintenance.",
      },
      {
        label: "Warehouses & Docks (/warehouses)",
        detail: "Balance bay utilization, inventory stock, and outbound pick-ticket readiness.",
      },
    ],
    quickTip:
      "Add at least one approved carrier and active warehouse first so incoming orders score cleanly.",
    primaryRoute: "/carriers",
    primaryCtaLabel: "Configure Carriers",
  },
  {
    id: "orders-planning",
    kicker: "03 · Intake to Dispatch",
    title: "Turn customer orders into scored carrier dispatches",
    description:
      "Capture single, 3PL multi-client, or international freight orders, then let the planning engine match warehouses, fleet vehicles, and top-rated carriers.",
    highlights: [
      {
        label: "Multi-Vertical Order Intake (/orders)",
        detail: "Courier, enterprise B2B, international customs, and 3PL client accounts.",
      },
      {
        label: "6-Factor Carrier Scoring (/planning)",
        detail: "Rank candidate quotes on on-time rate, damage index, corridor fit, and cost.",
      },
      {
        label: "Live Shipments & Map (/shipments · /map)",
        detail: "Follow every leg from pickup scan to signed Proof of Delivery on the map.",
      },
    ],
    quickTip:
      "Open Planning (/planning) to compare scored carrier quotes side by side before confirming dispatch.",
    primaryRoute: "/orders",
    primaryCtaLabel: "Open Orders",
  },
  {
    id: "exceptions-approvals",
    kicker: "04 · Exceptions, Returns & Governance",
    title: "Resolve delays fast with policy-gated approvals",
    description:
      "AI agents investigate route disruptions and recommend recovery options while spend limits, human approvals, and RMA workflows protect margin.",
    highlights: [
      {
        label: "Exception Escalation (/exceptions)",
        detail: "Automatic detection for customs holds, missed ETAs, and stalled jobs.",
      },
      {
        label: "Audited Spend Sign-Off (/approvals)",
        detail: "Review above-threshold reroutes with clear cost delta and ETA-saved context.",
      },
      {
        label: "Reverse Logistics & RMA (/returns)",
        detail: "Authorize customer returns, log dock inspections, and close carrier claims.",
      },
    ],
    quickTip:
      "Configure your auto-approval spend ceiling in Settings so routine recoveries proceed without bottlenecks.",
    primaryRoute: "/exceptions",
    primaryCtaLabel: "View Exceptions",
  },
  {
    id: "intelligence-tactics",
    kicker: "05 · Intelligence, Tactics & Analytics",
    title: "Model corridor trade-offs and benchmark margin performance",
    description:
      "Move from reactive firefighting to proactive optimization with BI comparisons, mode-shift simulations, and longitudinal lane analytics.",
    highlights: [
      {
        label: "Business Intelligence (/intelligence)",
        detail: "Compare corridor margins, carrier win rates, and operational cost drivers.",
      },
      {
        label: "Logistics Tactics (/tactics)",
        detail: "Simulate road-to-rail or consolidation shifts before committing capacity.",
      },
      {
        label: "Network Analytics (/analytics)",
        detail: "Monitor OTIF reliability, cost per km, and 7-day emissions trends over time.",
      },
    ],
    quickTip:
      "Run a weekly Tactics scenario on your highest-spend corridors to uncover consolidation savings.",
    primaryRoute: "/intelligence",
    primaryCtaLabel: "Explore Intelligence",
  },
  {
    id: "customer-comms",
    kicker: "06 · Customer Portal, Comms & Docs",
    title: "Keep shippers informed and freight paperwork audit-ready",
    description:
      "Unify carrier and customer messaging, shipping documents, and support escalations so operations never loses context across scattered threads.",
    highlights: [
      {
        label: "Omnichannel Dispatch Log (/communications)",
        detail: "Send and audit email, WhatsApp, and Telegram milestone notifications.",
      },
      {
        label: "Freight Documents (/documents)",
        detail: "Generate and store Bills of Lading, commercial invoices, customs packs, and PODs.",
      },
      {
        label: "Customer Support Hub & Portal (/support · /track)",
        detail: "Operate, test, and embed Website Chat, WhatsApp, and Telegram bots for your own customers.",
      },
    ],
    quickTip:
      "Use Customer Support Hub (/support) for your own customers' bots, and the bottom-right LogisOps Help button whenever your team needs LogisOps platform support.",
    primaryRoute: "/support",
    primaryCtaLabel: "Open Customer Support Hub",
  },
  {
    id: "integrations-voice",
    kicker: "07 · Integrations, API & Voice Copilot",
    title: "Connect ERPs, signed webhooks, and hands-free Voice AI",
    description:
      "Stream orders and telematics via connectors or REST APIs, inspect background job queues, and query your live operations floor using voice or text.",
    highlights: [
      {
        label: "Connectors & API Docs (/integrations · /api-docs)",
        detail: "Bridge ERPs, carrier feeds, and HMAC-verified ingestion endpoints cleanly.",
      },
      {
        label: "Work Queue & Audit Trail (/queue · /activity)",
        detail: "Monitor background orchestration retries, dead-letter jobs, and audit logs.",
      },
      {
        label: "Live Voice Copilot (Top Bar)",
        detail: "Ask for delayed consignments, corridor summaries, or next actions hands-free.",
      },
    ],
    quickTip:
      "Click the microphone icon in the top bar anytime for a spoken or typed status briefing.",
    primaryRoute: "/integrations",
    primaryCtaLabel: "Open Integrations",
  },
  {
    id: "command-navigation",
    kicker: "08 · Shortcuts, Profile & Workspace Setup",
    title: "Jump anywhere in two keystrokes and manage your profile",
    description:
      "Press ⌘K (or /) from any screen to open the Command Palette, review your Profile & customer details, and configure team roles or tiers in Settings.",
    highlights: [
      {
        label: "⌘K / / Command Palette",
        detail: "Instant keyboard access across all modules and shipment references.",
      },
      {
        label: "Profile & Customer Details (/profile · /customers)",
        detail: "Edit your operator profile, company details, and customer contact records.",
      },
      {
        label: "Team Roles & Tour Replay (/settings · Top Bar ?)",
        detail: "Invite operators, adjust workspace tiers, or click ? anytime to replay this guide.",
      },
    ],
    quickTip:
      "Click your name at the bottom of the sidebar anytime to open Profile & Customer Details.",
    primaryRoute: "/profile",
    primaryCtaLabel: "Open Profile",
  },
];

export function clampSlideIndex(index: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(Math.trunc(index), total - 1));
}

export function nextSlideIndex(current: number, total: number): number {
  return clampSlideIndex(current + 1, total);
}

export function prevSlideIndex(current: number, total: number): number {
  return clampSlideIndex(current - 1, total);
}

export function resolveSwipeDirection(
  deltaX: number,
  threshold = 45,
): "next" | "prev" | null {
  if (!Number.isFinite(deltaX)) return null;
  if (deltaX <= -Math.abs(threshold)) return "next";
  if (deltaX >= Math.abs(threshold)) return "prev";
  return null;
}

export function shouldAutoOpenOnboarding(params: {
  hasPendingAuthTrigger: boolean;
  hasSeenTour: boolean;
  suppressOnSignIn: boolean;
  autostartParam: boolean;
}): boolean {
  if (params.autostartParam) return false;
  if (params.suppressOnSignIn) return false;
  if (params.hasPendingAuthTrigger) return true;
  if (!params.hasSeenTour) return true;
  return false;
}

export function markOnboardingPendingAfterAuth(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(ONBOARDING_PENDING_SESSION_KEY, "1");
  } catch {
    // Ignore restricted storage environments
  }
}
