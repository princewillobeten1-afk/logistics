"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudRain,
  Cpu,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Route,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";

type WorkflowTabId = "corridor" | "scoring" | "recovery" | "dispatch";
type CorridorModeId = "intermodal" | "air" | "ocean";
type WeightPresetId = "balanced" | "cost" | "speed" | "reliability";
type ChannelId = "telegram" | "whatsapp" | "console";

interface WorkflowTabMeta {
  id: WorkflowTabId;
  index: string;
  label: string;
  durationMs: number;
}

const WORKFLOW_TABS: WorkflowTabMeta[] = [
  { id: "corridor", index: "01", label: "Corridor Solver", durationMs: 9000 },
  { id: "scoring", index: "02", label: "Carrier Scoring", durationMs: 8500 },
  { id: "recovery", index: "03", label: "Policy Recovery", durationMs: 8500 },
  { id: "dispatch", index: "04", label: "Channel Dispatch", durationMs: 9000 },
];

interface CorridorWaypoint {
  code: string;
  name: string;
  coords: string;
  x: number;
  y: number;
}

const CORRIDOR_MODES: Record<
  CorridorModeId,
  {
    label: string;
    lane: string;
    shipmentRef: string;
    speedKmh: number;
    tempC: string;
    origin: CorridorWaypoint;
    hubSafe: CorridorWaypoint;
    hubDirect: CorridorWaypoint;
    destination: CorridorWaypoint;
    safePath: string;
    directPath: string;
    stormCenter: {
      x: number;
      y: number;
      label: string;
      copyName: string;
      severity: string;
    };
    baseHours: number;
    weatherDeltaHours: number;
    distanceKm: number;
    co2Kg: number;
    costUsd: number;
    slaPct: string;
    conveyance: string;
    legProgressPct: number;
  }
> = {
  intermodal: {
    label: "Road + Rail",
    lane: "RTM-DE-408",
    shipmentRef: "SHP-8841",
    speedKmh: 78,
    tempC: "4.1°C",
    origin: { code: "RTM", name: "Rotterdam", coords: "51.92°N", x: 64, y: 162 },
    hubSafe: { code: "DUI", name: "Duisburg Rail", coords: "Bypass N", x: 258, y: 74 },
    hubDirect: { code: "COL", name: "Cologne A3", coords: "Storm Risk", x: 266, y: 170 },
    destination: { code: "MUC", name: "Munich Hub", coords: "48.13°N", x: 488, y: 118 },
    safePath: "M 64 162 C 128 110, 184 70, 258 74 C 338 78, 412 98, 488 118",
    directPath: "M 64 162 C 138 168, 200 174, 266 170 C 344 166, 418 142, 488 118",
    stormCenter: {
      x: 274,
      y: 168,
      label: "Ruhr Wind Advisory",
      copyName: "Ruhr wind advisory",
      severity: "GUST 78 KM/H",
    },
    baseHours: 18,
    weatherDeltaHours: 2,
    distanceKm: 842,
    co2Kg: 318,
    costUsd: 2140,
    slaPct: "98.6%",
    conveyance: "Electric Rail Shuttle + Regional Tractor",
    legProgressPct: 64,
  },
  air: {
    label: "Priority Air",
    lane: "AMS-MUC-219",
    shipmentRef: "AIR-2194",
    speedKmh: 740,
    tempC: "2.8°C",
    origin: { code: "AMS", name: "Schiphol", coords: "52.31°N", x: 68, y: 148 },
    hubSafe: { code: "FRA", name: "Frankfurt Air", coords: "Clear Vector", x: 274, y: 72 },
    hubDirect: { code: "STR", name: "Stuttgart Cell", coords: "Turbulence", x: 272, y: 172 },
    destination: { code: "MUC", name: "Munich Cargo", coords: "48.35°N", x: 488, y: 124 },
    safePath: "M 68 148 C 136 94, 206 68, 274 72 C 350 76, 422 102, 488 124",
    directPath: "M 68 148 C 142 170, 206 178, 272 172 C 348 166, 422 146, 488 124",
    stormCenter: {
      x: 276,
      y: 170,
      label: "Convective Cell",
      copyName: "Stuttgart convective cell",
      severity: "CELL LVL-3",
    },
    baseHours: 5,
    weatherDeltaHours: 1,
    distanceKm: 678,
    co2Kg: 1290,
    costUsd: 4680,
    slaPct: "99.4%",
    conveyance: "ULD Widebody Freighter + Final-Mile Van",
    legProgressPct: 78,
  },
  ocean: {
    label: "Short-Sea + Road",
    lane: "ANT-HAM-772",
    shipmentRef: "SEA-7720",
    speedKmh: 34,
    tempC: "6.4°C",
    origin: { code: "ANT", name: "Antwerp", coords: "51.26°N", x: 60, y: 172 },
    hubSafe: { code: "HAM", name: "Hamburg Quay", coords: "Elbe Clear", x: 266, y: 72 },
    hubDirect: { code: "BRE", name: "North Sea Swell", coords: "+4h Gale", x: 264, y: 168 },
    destination: { code: "BER", name: "Berlin Depot", coords: "52.52°N", x: 488, y: 116 },
    safePath: "M 60 172 C 122 114, 192 70, 266 72 C 344 74, 418 96, 488 116",
    directPath: "M 60 172 C 136 174, 198 174, 264 168 C 344 160, 418 138, 488 116",
    stormCenter: {
      x: 268,
      y: 166,
      label: "Coastal Gale Zone",
      copyName: "North Sea coastal gale zone",
      severity: "SWELL 4.2M",
    },
    baseHours: 42,
    weatherDeltaHours: 4,
    distanceKm: 915,
    co2Kg: 194,
    costUsd: 1620,
    slaPct: "97.2%",
    conveyance: "40ft High-Cube Feeder + Drayage",
    legProgressPct: 51,
  },
};

interface CarrierBid {
  id: string;
  name: string;
  contract: string;
  quoteUsd: number;
  transitHours: number;
  onTimePct: number;
  carbonScore: number;
  capacityScore: number;
  complianceScore: number;
  ediLatencyMs: number;
}

const CARRIER_BIDS: CarrierBid[] = [
  {
    id: "nordic-line",
    name: "Nordic Intermodal Express",
    contract: "Tier-1 Contract · EDI 204",
    quoteUsd: 2190,
    transitHours: 19,
    onTimePct: 98.4,
    carbonScore: 94,
    capacityScore: 92,
    complianceScore: 99,
    ediLatencyMs: 28,
  },
  {
    id: "euro-haul",
    name: "EuroFreight Direct",
    contract: "Spot Rate · REST Webhook",
    quoteUsd: 1980,
    transitHours: 26,
    onTimePct: 91.2,
    carbonScore: 76,
    capacityScore: 84,
    complianceScore: 93,
    ediLatencyMs: 64,
  },
  {
    id: "alpine-air",
    name: "Alpine Priority Cargo",
    contract: "Expedited SLA · API Tender",
    quoteUsd: 3340,
    transitHours: 11,
    onTimePct: 99.3,
    carbonScore: 62,
    capacityScore: 96,
    complianceScore: 99,
    ediLatencyMs: 19,
  },
];

const WEIGHT_PRESETS: Record<
  WeightPresetId,
  {
    label: string;
    weights: {
      price: number;
      speed: number;
      reliability: number;
      carbon: number;
      capacity: number;
      compliance: number;
    };
  }
> = {
  balanced: {
    label: "Balanced SLA",
    weights: { price: 0.25, speed: 0.2, reliability: 0.25, carbon: 0.1, capacity: 0.1, compliance: 0.1 },
  },
  cost: {
    label: "Lowest Cost",
    weights: { price: 0.5, speed: 0.1, reliability: 0.15, carbon: 0.05, capacity: 0.1, compliance: 0.1 },
  },
  speed: {
    label: "Fastest Transit",
    weights: { price: 0.1, speed: 0.48, reliability: 0.2, carbon: 0.04, capacity: 0.1, compliance: 0.08 },
  },
  reliability: {
    label: "Max On-Time",
    weights: { price: 0.12, speed: 0.15, reliability: 0.45, carbon: 0.05, capacity: 0.13, compliance: 0.1 },
  },
};

const FACTOR_LABELS: Array<{ key: keyof (typeof WEIGHT_PRESETS)["balanced"]["weights"]; label: string }> = [
  { key: "price", label: "Price" },
  { key: "speed", label: "Speed" },
  { key: "reliability", label: "SLA" },
  { key: "carbon", label: "Carbon" },
  { key: "capacity", label: "Capacity" },
  { key: "compliance", label: "Compliance" },
];

const CHANNEL_TRANSCRIPTS: Record<
  ChannelId,
  {
    label: string;
    handle: string;
    inboundLabel: string;
    protocol: string;
    prompts: Array<{
      id: string;
      buttonLabel: string;
      timestamp: string;
      latencyMs: number;
      userMessage: string;
      reply: string;
      auditAction: string;
      payloadPreview: string;
    }>;
  }
> = {
  telegram: {
    label: "Telegram Bot",
    handle: "@ControlTowerOpsBot",
    inboundLabel: "Driver & Shipper Command",
    protocol: "MTProto Webhook · RLS Scoped",
    prompts: [
      {
        id: "eta",
        buttonLabel: "Check live ETA",
        timestamp: "14:08:12 CET",
        latencyMs: 48,
        userMessage: "/eta CT-8841",
        reply:
          "Shipment CT-8841 is 118 km outside Munich North Hub on A9. Current ETA 14:20 CET (12m ahead of SLA window). Seal & temperature telemetry nominal (4.1°C).",
        auditAction: "Read-only live state lookup · 48ms · Tenant verified",
        payloadPreview: `{"event":"eta.query","ref":"CT-8841","eta":"14:20Z","sla_margin":"+12m","temp_c":4.1}`,
      },
      {
        id: "delay",
        buttonLabel: "Report port gate delay",
        timestamp: "14:11:04 CET",
        latencyMs: 62,
        userMessage: "/delay CT-8841 port gate queue 95m",
        reply:
          "Logged 95m delay on CT-8841. Policy gate verified reserve slot at Dock B4 and updated consignee ETA to 15:40 CET with zero penalty.",
        auditAction: "Shipment event persisted · Consignee notified via webhook",
        payloadPreview: `{"event":"exception.logged","ref":"CT-8841","delay_m":95,"dock":"B4","penalty_usd":0}`,
      },
    ],
  },
  whatsapp: {
    label: "WhatsApp Dispatch",
    handle: "Verified Business Line",
    inboundLabel: "Customer Service Thread",
    protocol: "Meta Cloud API · HMAC-SHA256",
    prompts: [
      {
        id: "eta",
        buttonLabel: "Verify delivery window",
        timestamp: "14:14:29 CET",
        latencyMs: 54,
        userMessage: "Can pallet order PO-4419 arrive before 17:00 today?",
        reply:
          "Confirmed. Order PO-4419 cleared customs at 09:14 and is assigned to Tractor #19 (ETA 15:35). Receiving dock confirmation attached.",
        auditAction: "State-backed customer reply · Zero unverified fields",
        payloadPreview: `{"event":"order.eta_confirmed","po":"PO-4419","tractor":"TR-19","eta":"15:35Z"}`,
      },
      {
        id: "delay",
        buttonLabel: "Request dock redirect",
        timestamp: "14:16:51 CET",
        latencyMs: 71,
        userMessage: "Redirect PO-4419 from Dock East to Cold Storage 2.",
        reply:
          "Dock update accepted within policy bounds (+0 USD delta). Updated waybill sent to driver handheld and WMS receiving queue.",
        auditAction: "Dock override committed · Policy v4.2 compliant",
        payloadPreview: `{"event":"dock.reassigned","po":"PO-4419","target":"COLD-2","cost_delta":0}`,
      },
    ],
  },
  console: {
    label: "Ops Webhook",
    handle: "POST /api/webhooks/dispatch",
    inboundLabel: "ERP Autonomous Trigger",
    protocol: "Idempotent REST · Signed JWT",
    prompts: [
      {
        id: "eta",
        buttonLabel: "Verify tender award",
        timestamp: "14:19:03 CET",
        latencyMs: 34,
        userMessage: "event: tender.evaluated · ref: CT-8841 · delta: +$210",
        reply:
          "Tender CT-8841 auto-awarded to Nordic Intermodal Express (score 93.4/100). Spend cap headroom remaining: $2,810.",
        auditAction: "Signed HMAC webhook dispatched · Idempotency key stored",
        payloadPreview: `{"event":"tender.awarded","carrier":"nordic-line","score":93.4,"headroom_usd":2810}`,
      },
      {
        id: "delay",
        buttonLabel: "Trigger spend escalation",
        timestamp: "14:22:18 CET",
        latencyMs: 41,
        userMessage: "event: sla.risk · ref: CT-8841 · storm_alert: SEVERE",
        reply:
          "Expedited reroute quote ($4,890) exceeds $4,500 spend cap. Tender paused automatically and routed to Shift Supervisor queue.",
        auditAction: "Human approval gate engaged · Zero unapproved spend",
        payloadPreview: `{"event":"approval.required","quote_usd":4890,"cap_usd":4500,"queue":"shift-lead"}`,
      },
    ],
  },
};

export function HeroWorkflowShowcase() {
  const [activeTab, setActiveTab] = useState<WorkflowTabId>("corridor");
  const [corridorMode, setCorridorMode] = useState<CorridorModeId>("intermodal");
  const [weatherRouting, setWeatherRouting] = useState<boolean>(true);
  const [weightPreset, setWeightPreset] = useState<WeightPresetId>("balanced");
  const [disruptionActive, setDisruptionActive] = useState<boolean>(true);
  const [spendCap, setSpendCap] = useState<number>(4800);
  const [activeChannel, setActiveChannel] = useState<ChannelId>("telegram");
  const [activePromptIdx, setActivePromptIdx] = useState<number>(0);

  // Cinematic auto-play state
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(false);
  const [sceneProgress, setSceneProgress] = useState<number>(0);
  const [sceneTick, setSceneTick] = useState<number>(0);

  // Channel dispatch streaming simulation state
  const [dispatchPhase, setDispatchPhase] = useState<"typing" | "streaming" | "done">("done");
  const [revealedChars, setRevealedChars] = useState<number>(999);

  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Respect prefers-reduced-motion on mount and change
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      setPrefersReducedMotion(mq.matches);
      if (mq.matches) {
        setIsPlaying(false);
      }
    };
    sync();
    mq.addEventListener?.("change", sync);
    return () => mq.removeEventListener?.("change", sync);
  }, []);

  const currentTabMeta = useMemo(
    () => WORKFLOW_TABS.find((t) => t.id === activeTab) ?? WORKFLOW_TABS[0],
    [activeTab],
  );

  // Pause auto-play smoothly when the user manually interacts with a control
  const pauseForManualControl = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const handleSelectTab = useCallback((tabId: WorkflowTabId, manual = true) => {
    setActiveTab(tabId);
    setSceneProgress(0);
    setSceneTick(0);
    if (manual) {
      setIsPlaying(false);
    }
  }, []);

  const handleReplayScene = useCallback(() => {
    setSceneProgress(0);
    setSceneTick((t) => t + 1);
    if (activeTab === "corridor") {
      setCorridorMode("intermodal");
      setWeatherRouting(false);
    } else if (activeTab === "scoring") {
      setWeightPreset("balanced");
    } else if (activeTab === "recovery") {
      setDisruptionActive(true);
      setSpendCap(4000);
    } else if (activeTab === "dispatch") {
      setActivePromptIdx((prev) => prev);
    }
    if (!prefersReducedMotion) {
      setIsPlaying(true);
    }
  }, [activeTab, prefersReducedMotion]);

  // Master cinema progress timer + auto-advance across the 4 scenes
  useEffect(() => {
    if (!isPlaying || prefersReducedMotion) return;

    const duration = currentTabMeta.durationMs;
    const intervalMs = 60;
    const step = (intervalMs / duration) * 100;

    const timer = window.setInterval(() => {
      setSceneProgress((prev) => {
        const next = prev + step;
        if (next >= 100) {
          const currentIdx = WORKFLOW_TABS.findIndex((t) => t.id === activeTab);
          const nextTab = WORKFLOW_TABS[(currentIdx + 1) % WORKFLOW_TABS.length].id;
          setActiveTab(nextTab);
          return 0;
        }
        return next;
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPlaying, prefersReducedMotion, activeTab, currentTabMeta.durationMs]);

  // In-scene choreographed story beats when auto-playing
  useEffect(() => {
    if (!isPlaying || prefersReducedMotion) return;

    const timeouts: number[] = [];

    if (activeTab === "corridor") {
      // Beat 1: Show storm exposure -> Beat 2: Autonomous reroute around storm -> Beat 3: Priority Air comparison
      setCorridorMode("intermodal");
      setWeatherRouting(false);
      timeouts.push(
        window.setTimeout(() => setWeatherRouting(true), 2200),
        window.setTimeout(() => setCorridorMode("air"), 5600),
      );
    } else if (activeTab === "scoring") {
      // Cycle weight presets so viewers watch the leaderboard dynamically re-rank
      setWeightPreset("balanced");
      timeouts.push(
        window.setTimeout(() => setWeightPreset("cost"), 2400),
        window.setTimeout(() => setWeightPreset("speed"), 5000),
        window.setTimeout(() => setWeightPreset("reliability"), 7100),
      );
    } else if (activeTab === "recovery") {
      // Show disruption exceeding strict cap -> escalate -> raise cap -> auto-approved
      setDisruptionActive(true);
      setSpendCap(3750);
      timeouts.push(
        window.setTimeout(() => setSpendCap(5000), 3400),
        window.setTimeout(() => setDisruptionActive(false), 6400),
      );
    } else if (activeTab === "dispatch") {
      // Show Telegram live query -> switch to Ops Webhook escalation
      setActiveChannel("telegram");
      setActivePromptIdx(0);
      timeouts.push(
        window.setTimeout(() => {
          setActiveChannel("console");
          setActivePromptIdx(1);
        }, 4600),
      );
    }

    return () => {
      timeouts.forEach((id) => window.clearTimeout(id));
    };
  }, [activeTab, isPlaying, prefersReducedMotion, sceneTick]);

  const activeCorridor = CORRIDOR_MODES[corridorMode];
  const effectiveHours = activeCorridor.baseHours + (weatherRouting ? 0 : activeCorridor.weatherDeltaHours);
  const activeHub = weatherRouting ? activeCorridor.hubSafe : activeCorridor.hubDirect;
  const activeSvgPath = weatherRouting ? activeCorridor.safePath : activeCorridor.directPath;

  const rankedBids = useMemo(() => {
    const w = WEIGHT_PRESETS[weightPreset].weights;
    return [...CARRIER_BIDS]
      .map((bid) => {
        const priceScore = Math.max(40, Math.min(100, Math.round((1980 / bid.quoteUsd) * 100)));
        const speedScore = Math.max(40, Math.min(100, Math.round((11 / bid.transitHours) * 100)));
        const reliabilityScore = Math.round(bid.onTimePct);
        const total = Number(
          (
            priceScore * w.price +
            speedScore * w.speed +
            reliabilityScore * w.reliability +
            bid.carbonScore * w.carbon +
            bid.capacityScore * w.capacity +
            bid.complianceScore * w.compliance
          ).toFixed(1),
        );
        return {
          ...bid,
          priceScore,
          speedScore,
          reliabilityScore,
          total,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [weightPreset]);

  const winnerLead = useMemo(() => {
    if (rankedBids.length < 2) return 0;
    return Number((rankedBids[0].total - rankedBids[1].total).toFixed(1));
  }, [rankedBids]);

  const recoveryQuoteUsd = disruptionActive ? 4650 : 2190;
  const recoveryApproved = recoveryQuoteUsd <= spendCap;
  const recoveryDeltaUsd = spendCap - recoveryQuoteUsd;
  const capUtilizationPct = Math.min(100, Math.round((recoveryQuoteUsd / 6000) * 100));
  const capLinePct = Math.min(100, Math.round((spendCap / 6000) * 100));

  const channelData = CHANNEL_TRANSCRIPTS[activeChannel];
  const currentPrompt = channelData.prompts[activePromptIdx] ?? channelData.prompts[0];

  // Realistic typing -> streaming text reveal on Channel Dispatch
  useEffect(() => {
    if (activeTab !== "dispatch") return;
    if (prefersReducedMotion) {
      setDispatchPhase("done");
      setRevealedChars(currentPrompt.reply.length);
      return;
    }

    setDispatchPhase("typing");
    setRevealedChars(0);

    let streamInterval: number | undefined;
    const typingTimer = window.setTimeout(() => {
      setDispatchPhase("streaming");
      streamInterval = window.setInterval(() => {
        setRevealedChars((prev) => {
          const next = prev + 6;
          if (next >= currentPrompt.reply.length) {
            if (streamInterval !== undefined) window.clearInterval(streamInterval);
            setDispatchPhase("done");
            return currentPrompt.reply.length;
          }
          return next;
        });
      }, 24);
    }, 520);

    return () => {
      window.clearTimeout(typingTimer);
      if (streamInterval !== undefined) window.clearInterval(streamInterval);
    };
  }, [activeTab, activeChannel, activePromptIdx, currentPrompt.reply, prefersReducedMotion, sceneTick]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      const nextIdx = (idx + 1) % WORKFLOW_TABS.length;
      handleSelectTab(WORKFLOW_TABS[nextIdx].id, true);
      tabButtonRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      const prevIdx = (idx - 1 + WORKFLOW_TABS.length) % WORKFLOW_TABS.length;
      handleSelectTab(WORKFLOW_TABS[prevIdx].id, true);
      tabButtonRefs.current[prevIdx]?.focus();
    }
  };

  return (
    <div className="lp-stage-frame">
      <div className="lp-stage-dark" aria-label="Interactive LogisOps workflow preview">
        {/* Top Tab Rail + Live Playback Controls */}
        <div className="lp-stage-header">
          <div className="lp-stage-tabs" role="tablist" aria-label="Autonomous workflow stages">
            {WORKFLOW_TABS.map((tab, idx) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabButtonRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`lp-tab-${tab.id}`}
                  aria-selected={isActive}
                  aria-controls={`lp-panel-${tab.id}`}
                  tabIndex={isActive ? 0 : -1}
                  className={`lp-stage-tab${isActive ? " is-active" : ""}`}
                  onClick={() => handleSelectTab(tab.id, true)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                >
                  <span className="lp-stage-tab-num">{tab.index}</span>
                  <span className="lp-stage-tab-label">{tab.label}</span>
                  {isActive ? (
                    <motion.span
                      layoutId="lp-hero-tab-line"
                      className="lp-stage-tab-line"
                      transition={{ type: "spring", stiffness: 460, damping: 38 }}
                    >
                      {isPlaying && !prefersReducedMotion ? (
                        <span
                          className="lp-stage-tab-progress"
                          style={{ transform: `scaleX(${Math.min(1, sceneProgress / 100)})` }}
                        />
                      ) : null}
                    </motion.span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="lp-stage-playback">
            <span className={`lp-stage-live-pill${isPlaying ? " is-live" : ""}`}>
              <span className="lp-stage-live-dot" aria-hidden="true" />
              {isPlaying ? "Live Reel" : "Interactive"}
            </span>

            <button
              type="button"
              className="lp-stage-ctrl-btn"
              onClick={() => setIsPlaying((prev) => !prev)}
              aria-label={isPlaying ? "Pause demo playback" : "Play demo playback"}
              title={isPlaying ? "Pause auto-play" : "Resume auto-play"}
            >
              {isPlaying ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
              <span>{isPlaying ? "Pause" : "Play"}</span>
            </button>

            <button
              type="button"
              className="lp-stage-ctrl-btn is-icon-only"
              onClick={handleReplayScene}
              aria-label="Replay current workflow scene"
              title="Replay scene"
            >
              <RotateCcw size={12} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Hairline-Structured Stage Workspace */}
        <div className="lp-stage-body">
          <AnimatePresence mode="wait">
            {activeTab === "corridor" ? (
              <motion.div
                key="corridor"
                id="lp-panel-corridor"
                role="tabpanel"
                aria-labelledby="lp-tab-corridor"
                className="lp-stage-panel"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="lp-stage-toolbar">
                  <div className="lp-stage-title-group">
                    <span className="lp-stage-kicker">
                      <Route size={13} aria-hidden="true" />
                      Corridor Engine · Lane {activeCorridor.lane}
                    </span>
                    <h3>Evaluate alternate freight modes against live corridor hazards</h3>
                  </div>

                  <div className="lp-stage-controls">
                    <div className="lp-seg-group" role="group" aria-label="Transport mode">
                      {(Object.keys(CORRIDOR_MODES) as CorridorModeId[]).map((modeKey) => (
                        <button
                          key={modeKey}
                          type="button"
                          className={`lp-seg-btn${corridorMode === modeKey ? " is-active" : ""}`}
                          onClick={() => {
                            pauseForManualControl();
                            setCorridorMode(modeKey);
                          }}
                        >
                          {CORRIDOR_MODES[modeKey].label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      className={`lp-dark-toggle${weatherRouting ? " is-on" : " is-alert"}`}
                      aria-pressed={weatherRouting}
                      onClick={() => {
                        pauseForManualControl();
                        setWeatherRouting((prev) => !prev);
                      }}
                    >
                      <CloudRain size={13} aria-hidden="true" />
                      <span>{weatherRouting ? "Weather avoidance on" : "Storm exposure active"}</span>
                    </button>
                  </div>
                </div>

                <div className="lp-stage-corridor-grid">
                  {/* Left: Tactical Geospatial Radar Canvas */}
                  <div className="lp-corridor-canvas-col">
                    <div className="lp-corridor-map-top">
                      <span className="lp-corridor-hud-badge">
                        <Radio size={12} aria-hidden="true" />
                        <span>{activeCorridor.shipmentRef}</span>
                        <span className="lp-corridor-hud-sep">·</span>
                        <span>{activeCorridor.speedKmh} km/h</span>
                        <span className="lp-corridor-hud-sep">·</span>
                        <span>{activeCorridor.tempC}</span>
                      </span>
                      <span className="lp-corridor-map-coord">
                        {activeCorridor.origin.code} → {activeHub.code} → {activeCorridor.destination.code}
                      </span>
                    </div>

                    <div className="lp-corridor-svg-wrap">
                      <svg
                        viewBox="0 0 560 250"
                        className="lp-corridor-svg"
                        role="img"
                        aria-label={`Route map from ${activeCorridor.origin.name} to ${activeCorridor.destination.name}`}
                      >
                        <defs>
                          <pattern
                            id="lpCorridorDots"
                            width="22"
                            height="22"
                            patternUnits="userSpaceOnUse"
                          >
                            <circle cx="1.5" cy="1.5" r="0.9" fill="rgba(255,255,255,0.1)" />
                          </pattern>
                          <radialGradient id="lpStormGlow" cx="50%" cy="50%" r="50%">
                            <stop offset="0%" stopColor="rgba(251, 191, 36, 0.28)" />
                            <stop offset="65%" stopColor="rgba(251, 191, 36, 0.08)" />
                            <stop offset="100%" stopColor="rgba(251, 191, 36, 0)" />
                          </radialGradient>
                          <linearGradient id="lpRadarSweepGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="rgba(251, 191, 36, 0.42)" />
                            <stop offset="100%" stopColor="rgba(251, 191, 36, 0)" />
                          </linearGradient>
                          <linearGradient id="lpRouteGlow" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#14b8a6" />
                            <stop offset="50%" stopColor="#2dd4bf" />
                            <stop offset="100%" stopColor="#5eead4" />
                          </linearGradient>
                          <filter id="lpGlowFilter" x="-20%" y="-20%" width="140%" height="140%">
                            <feGaussianBlur stdDeviation="3.2" result="blur" />
                            <feMerge>
                              <feMergeNode in="blur" />
                              <feMergeNode in="SourceGraphic" />
                            </feMerge>
                          </filter>
                        </defs>

                        {/* Dot matrix + subtle latitude/longitude tactical grid */}
                        <rect width="560" height="250" fill="url(#lpCorridorDots)" />
                        <g stroke="rgba(255,255,255,0.045)" strokeWidth="1">
                          <line x1="0" y1="62" x2="560" y2="62" />
                          <line x1="0" y1="126" x2="560" y2="126" />
                          <line x1="0" y1="190" x2="560" y2="190" />
                          <line x1="140" y1="0" x2="140" y2="250" />
                          <line x1="280" y1="0" x2="280" y2="250" />
                          <line x1="420" y1="0" x2="420" y2="250" />
                        </g>

                        {/* Coordinate axis ticks */}
                        <g fill="rgba(244,245,243,0.24)" fontSize="8.5" fontFamily="monospace">
                          <text x="10" y="58">52°N</text>
                          <text x="10" y="122">50°N</text>
                          <text x="10" y="186">48°N</text>
                          <text x="144" y="14">06°E</text>
                          <text x="284" y="14">09°E</text>
                          <text x="424" y="14">12°E</text>
                        </g>

                        {/* Faint regional feeder veins */}
                        <g stroke="rgba(45,212,191,0.07)" strokeWidth="1" fill="none">
                          <path d="M 64 162 Q 110 210, 178 228" />
                          <path d="M 258 74 Q 315 32, 390 26" />
                          <path d="M 488 118 Q 526 146, 554 176" />
                        </g>

                        {/* Weather hazard radar zone with live rotating sweep */}
                        <motion.g
                          animate={{
                            opacity: weatherRouting ? 0.85 : 1,
                            scale: weatherRouting ? 1 : 1.09,
                          }}
                          transition={{ duration: 0.3 }}
                          style={{
                            transformOrigin: `${activeCorridor.stormCenter.x}px ${activeCorridor.stormCenter.y}px`,
                          }}
                        >
                          <circle
                            cx={activeCorridor.stormCenter.x}
                            cy={activeCorridor.stormCenter.y}
                            r={48}
                            fill="url(#lpStormGlow)"
                          />
                          <circle
                            cx={activeCorridor.stormCenter.x}
                            cy={activeCorridor.stormCenter.y}
                            r={34}
                            className="lp-radar-ring-pulse"
                            fill="none"
                            stroke="rgba(251, 191, 36, 0.25)"
                            strokeWidth="1"
                          />
                          <circle
                            cx={activeCorridor.stormCenter.x}
                            cy={activeCorridor.stormCenter.y}
                            r={28}
                            fill="rgba(251, 191, 36, 0.05)"
                            stroke="rgba(251, 191, 36, 0.45)"
                            strokeWidth="1"
                            strokeDasharray="3 4"
                          />
                          {/* Rotating radar sweep wedge */}
                          <g
                            className="lp-radar-sweep"
                            style={{
                              transformOrigin: `${activeCorridor.stormCenter.x}px ${activeCorridor.stormCenter.y}px`,
                            }}
                          >
                            <path
                              d={`M ${activeCorridor.stormCenter.x} ${activeCorridor.stormCenter.y} L ${activeCorridor.stormCenter.x} ${activeCorridor.stormCenter.y - 28} A 28 28 0 0 1 ${activeCorridor.stormCenter.x + 24} ${activeCorridor.stormCenter.y - 14} Z`}
                              fill="url(#lpRadarSweepGrad)"
                            />
                            <line
                              x1={activeCorridor.stormCenter.x}
                              y1={activeCorridor.stormCenter.y}
                              x2={activeCorridor.stormCenter.x}
                              y2={activeCorridor.stormCenter.y - 28}
                              stroke="rgba(251, 191, 36, 0.72)"
                              strokeWidth="1.2"
                            />
                          </g>
                          <circle
                            cx={activeCorridor.stormCenter.x}
                            cy={activeCorridor.stormCenter.y}
                            r={11}
                            fill="none"
                            stroke="rgba(251, 191, 36, 0.34)"
                            strokeWidth="1"
                          />
                          <circle
                            cx={activeCorridor.stormCenter.x}
                            cy={activeCorridor.stormCenter.y}
                            r={2.5}
                            fill="#fbbf24"
                          />
                          <text
                            x={activeCorridor.stormCenter.x}
                            y={activeCorridor.stormCenter.y + 44}
                            textAnchor="middle"
                            fill="#fbbf24"
                            fontSize="10"
                            fontWeight="600"
                          >
                            {activeCorridor.stormCenter.label}
                          </text>
                          <text
                            x={activeCorridor.stormCenter.x}
                            y={activeCorridor.stormCenter.y + 56}
                            textAnchor="middle"
                            fill="rgba(251, 191, 36, 0.68)"
                            fontSize="8.5"
                            fontFamily="monospace"
                          >
                            {activeCorridor.stormCenter.severity}
                          </text>
                        </motion.g>

                        {/* Secondary ghost alternate path */}
                        <path
                          d={weatherRouting ? activeCorridor.directPath : activeCorridor.safePath}
                          fill="none"
                          stroke="rgba(255,255,255,0.14)"
                          strokeWidth="1.35"
                          strokeDasharray="3 5"
                        />

                        {/* Active glowing corridor trajectory under-stroke */}
                        <motion.path
                          d={activeSvgPath}
                          fill="none"
                          stroke={weatherRouting ? "rgba(45,212,191,0.28)" : "rgba(251,191,36,0.28)"}
                          strokeWidth="7"
                          strokeLinecap="round"
                          initial={false}
                          animate={{ d: activeSvgPath }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        />

                        {/* Active solid corridor line */}
                        <motion.path
                          d={activeSvgPath}
                          fill="none"
                          stroke={weatherRouting ? "url(#lpRouteGlow)" : "#fbbf24"}
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          filter="url(#lpGlowFilter)"
                          initial={false}
                          animate={{ d: activeSvgPath }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        />

                        {/* Flowing directional telemetry stream overlay */}
                        <motion.path
                          d={activeSvgPath}
                          fill="none"
                          stroke={weatherRouting ? "#ccfbf1" : "#fef3c7"}
                          strokeWidth="1.5"
                          strokeDasharray="6 14"
                          strokeLinecap="round"
                          className="lp-corridor-flow-dash"
                          initial={false}
                          animate={{ d: activeSvgPath }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        />

                        {/* Traveling telemetry beacon along active path */}
                        {!prefersReducedMotion ? (
                          <>
                            <circle r="11" fill={weatherRouting ? "rgba(45,212,191,0.22)" : "rgba(251,191,36,0.24)"}>
                              <animateMotion dur="3.1s" repeatCount="indefinite" path={activeSvgPath} />
                            </circle>
                            <circle
                              r="4.5"
                              fill={weatherRouting ? "#5eead4" : "#fde68a"}
                              stroke="#0a0e0e"
                              strokeWidth="1.4"
                            >
                              <animateMotion dur="3.1s" repeatCount="indefinite" path={activeSvgPath} />
                            </circle>
                          </>
                        ) : null}

                        {/* Origin Node */}
                        <g transform={`translate(${activeCorridor.origin.x}, ${activeCorridor.origin.y})`}>
                          <circle r="11" fill="rgba(45,212,191,0.14)" />
                          <circle r="4.5" fill="#2dd4bf" stroke="#0a0e0e" strokeWidth="2" />
                          <text x="0" y="-16" textAnchor="middle" fill="#f4f5f3" fontSize="11" fontWeight="600">
                            {activeCorridor.origin.name}
                          </text>
                          <text x="0" y="23" textAnchor="middle" fill="#929d9a" fontSize="9.5" fontWeight="500">
                            {activeCorridor.origin.code} · {activeCorridor.origin.coords}
                          </text>
                        </g>

                        {/* Active Hub Node */}
                        <motion.g
                          initial={false}
                          animate={{ x: activeHub.x, y: activeHub.y }}
                          transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
                        >
                          <circle
                            r="12"
                            fill={weatherRouting ? "rgba(45,212,191,0.16)" : "rgba(251,191,36,0.2)"}
                          />
                          <circle
                            r="4.5"
                            fill={weatherRouting ? "#2dd4bf" : "#fbbf24"}
                            stroke="#0a0e0e"
                            strokeWidth="2"
                          />
                          <text
                            x="0"
                            y={weatherRouting ? -16 : -28}
                            textAnchor="middle"
                            fill="#f4f5f3"
                            fontSize="10.5"
                            fontWeight="600"
                          >
                            {activeHub.name}
                          </text>
                          <text
                            x="0"
                            y={weatherRouting ? 21 : -15}
                            textAnchor="middle"
                            fill={weatherRouting ? "#2dd4bf" : "#fbbf24"}
                            fontSize="9.5"
                            fontWeight="600"
                          >
                            {activeHub.coords}
                          </text>
                        </motion.g>

                        {/* Destination Node */}
                        <g transform={`translate(${activeCorridor.destination.x}, ${activeCorridor.destination.y})`}>
                          <circle r="11" fill="rgba(244,245,243,0.12)" />
                          <circle r="4.5" fill="#f4f5f3" stroke="#0a0e0e" strokeWidth="2" />
                          <text x="0" y="-16" textAnchor="middle" fill="#f4f5f3" fontSize="11" fontWeight="600">
                            {activeCorridor.destination.name}
                          </text>
                          <text x="0" y="23" textAnchor="middle" fill="#929d9a" fontSize="9.5" fontWeight="500">
                            {activeCorridor.destination.code} · {activeCorridor.destination.coords}
                          </text>
                        </g>
                      </svg>
                    </div>

                    {/* Live Multi-Leg Progress Strip */}
                    <div className="lp-corridor-leg-strip">
                      <div className="lp-corridor-leg-labels">
                        <span>
                          Leg 1 · {activeCorridor.origin.code} → {activeHub.code}
                        </span>
                        <span className="lp-corridor-leg-status">
                          {activeCorridor.legProgressPct}% Complete · GPS Lock 12ms
                        </span>
                      </div>
                      <div className="lp-corridor-leg-bar" aria-hidden="true">
                        <motion.div
                          className={`lp-corridor-leg-fill${weatherRouting ? "" : " is-warn"}`}
                          initial={false}
                          animate={{ width: `${activeCorridor.legProgressPct}%` }}
                          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </div>
                    </div>

                    <div className="lp-stage-conveyance">
                      <span>Assigned Conveyance</span>
                      <strong>{activeCorridor.conveyance}</strong>
                    </div>
                  </div>

                  {/* Right: Hairline-Divided Metric Ledger + Live Verdict & Event Trace */}
                  <div className="lp-stage-metrics-col">
                    <div className="lp-stage-kpi-grid">
                      <div className="lp-stage-kpi">
                        <span>Corridor Distance</span>
                        <motion.strong
                          key={`dist-${corridorMode}`}
                          initial={{ opacity: 0.4, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          {activeCorridor.distanceKm} km
                        </motion.strong>
                      </div>
                      <div className="lp-stage-kpi">
                        <span>Estimated Transit</span>
                        <motion.strong
                          key={`hrs-${corridorMode}-${weatherRouting}`}
                          initial={{ opacity: 0.4, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          {effectiveHours}h 00m
                          {!weatherRouting ? (
                            <em className="lp-kpi-delta is-warn">+{activeCorridor.weatherDeltaHours}h</em>
                          ) : (
                            <em className="lp-kpi-delta is-ok">On SLA</em>
                          )}
                        </motion.strong>
                      </div>
                      <div className="lp-stage-kpi">
                        <span>Carbon Footprint</span>
                        <motion.strong
                          key={`co2-${corridorMode}`}
                          initial={{ opacity: 0.4, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          {activeCorridor.co2Kg} kg CO₂e
                        </motion.strong>
                      </div>
                      <div className="lp-stage-kpi">
                        <span>Projected Cost</span>
                        <motion.strong
                          key={`cost-${corridorMode}`}
                          initial={{ opacity: 0.4, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.22 }}
                        >
                          ${activeCorridor.costUsd.toLocaleString("en-US")}
                        </motion.strong>
                      </div>
                    </div>

                    <div className={`lp-stage-verdict${weatherRouting ? "" : " is-warn"}`}>
                      <div className="lp-stage-verdict-head">
                        {weatherRouting ? (
                          <CheckCircle2 size={14} aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={14} aria-hidden="true" />
                        )}
                        <span>
                          {weatherRouting
                            ? `SLA Protected · ${activeCorridor.slaPct} On-Time`
                            : "Weather Exposure · Variance Risk"}
                        </span>
                      </div>
                      <p>
                        {weatherRouting
                          ? `Corridor bypasses the ${activeCorridor.stormCenter.copyName} via ${activeHub.name}, preserving full delivery margin with zero SLA penalty.`
                          : `Direct vector intersects the ${activeCorridor.stormCenter.copyName}. Expect +${activeCorridor.weatherDeltaHours}h transit variance unless avoidance is active.`}
                      </p>

                      <div className="lp-stage-mini-log" aria-label="Solver telemetry trace">
                        <div className="lp-stage-mini-log-row">
                          <span className="lp-log-time">14:04:01</span>
                          <span>Hazard cell ingested ({activeCorridor.stormCenter.severity})</span>
                        </div>
                        <div className="lp-stage-mini-log-row is-highlight">
                          <span className="lp-log-time">14:04:02</span>
                          <span>
                            {weatherRouting
                              ? `Autonomous bypass locked via ${activeHub.code} · 0 penalties`
                              : `Awaiting weather avoidance lock (+${activeCorridor.weatherDeltaHours}h ETA risk)`}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : null}

            {activeTab === "scoring" ? (
              <motion.div
                key="scoring"
                id="lp-panel-scoring"
                role="tabpanel"
                aria-labelledby="lp-tab-scoring"
                className="lp-stage-panel"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="lp-stage-toolbar">
                  <div className="lp-stage-title-group">
                    <span className="lp-stage-kicker">
                      <Scale size={13} aria-hidden="true" />
                      6-Factor Weighted Scoring · Auditable Bid Math
                    </span>
                    <h3>Adjust lane priorities to inspect real-time carrier selection</h3>
                  </div>

                  <div className="lp-seg-group" role="group" aria-label="Scoring weight preset">
                    {(Object.keys(WEIGHT_PRESETS) as WeightPresetId[]).map((presetKey) => (
                      <button
                        key={presetKey}
                        type="button"
                        className={`lp-seg-btn${weightPreset === presetKey ? " is-active" : ""}`}
                        onClick={() => {
                          pauseForManualControl();
                          setWeightPreset(presetKey);
                        }}
                      >
                        {WEIGHT_PRESETS[presetKey].label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live 6-Factor Weight Distribution Strip */}
                <div className="lp-weight-matrix" aria-label="Active scoring weights">
                  {FACTOR_LABELS.map((factor) => {
                    const pct = Math.round(WEIGHT_PRESETS[weightPreset].weights[factor.key] * 100);
                    return (
                      <div key={factor.key} className="lp-weight-pill">
                        <div className="lp-weight-pill-head">
                          <span>{factor.label}</span>
                          <strong>{pct}%</strong>
                        </div>
                        <div className="lp-weight-pill-track" aria-hidden="true">
                          <motion.div
                            className="lp-weight-pill-fill"
                            initial={false}
                            animate={{ width: `${Math.min(100, pct * 2)}%` }}
                            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <LayoutGroup id="hero-carrier-leaderboard">
                  <div className="lp-dark-bids">
                    {rankedBids.map((bid, idx) => (
                      <motion.div
                        key={bid.id}
                        layout
                        transition={{ type: "spring", stiffness: 360, damping: 32 }}
                        className={`lp-dark-bid-row${idx === 0 ? " is-top" : ""}`}
                      >
                        <div className="lp-dark-bid-main">
                          <span className={`lp-dark-bid-rank${idx === 0 ? " is-award" : ""}`}>0{idx + 1}</span>
                          <div className="lp-dark-bid-info">
                            <div className="lp-dark-bid-title">
                              <strong>{bid.name}</strong>
                              {idx === 0 ? (
                                <span className="lp-dark-bid-win">
                                  <Sparkles size={11} aria-hidden="true" />
                                  Awarded · +{winnerLead} pts lead
                                </span>
                              ) : null}
                            </div>
                            <span className="lp-dark-bid-meta">
                              {bid.contract} · {bid.transitHours}h transit · {bid.onTimePct}% SLA ·{" "}
                              {bid.ediLatencyMs}ms API
                            </span>

                            {/* Mini 4-factor breakdown pills */}
                            <div className="lp-bid-factor-chips" aria-hidden="true">
                              <span>Price {bid.priceScore}</span>
                              <span>Speed {bid.speedScore}</span>
                              <span>SLA {bid.reliabilityScore}</span>
                              <span>CO₂ {bid.carbonScore}</span>
                            </div>
                          </div>
                        </div>

                        <div className="lp-dark-bid-score-col">
                          <div className="lp-dark-bid-nums">
                            <span className="lp-dark-bid-price">${bid.quoteUsd.toLocaleString("en-US")}</span>
                            <strong className="lp-dark-bid-pts">{bid.total} pts</strong>
                          </div>
                          <div className="lp-dark-bar-track" aria-hidden="true">
                            <motion.div
                              className={`lp-dark-bar-fill${idx === 0 ? " is-top" : ""}`}
                              initial={false}
                              animate={{ width: `${Math.min(100, bid.total)}%` }}
                              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                            />
                          </div>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                </LayoutGroup>

                <div className="lp-stage-footer-strip">
                  <span className="lp-footer-chip">
                    <Cpu size={12} aria-hidden="true" />
                    Deterministic Engine · 3 bids scored in 34ms
                  </span>
                  <span className="lp-footer-chip is-accent">
                    <CheckCircle2 size={12} aria-hidden="true" />
                    Winner: {rankedBids[0]?.name} · Ready for EDI 204 Tender
                  </span>
                </div>
              </motion.div>
            ) : null}

            {activeTab === "recovery" ? (
              <motion.div
                key="recovery"
                id="lp-panel-recovery"
                role="tabpanel"
                aria-labelledby="lp-tab-recovery"
                className="lp-stage-panel"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="lp-stage-toolbar">
                  <div className="lp-stage-title-group">
                    <span className="lp-stage-kicker">
                      <ShieldCheck size={13} aria-hidden="true" />
                      Pre-Award Policy Guardrails · Versioned Spend Caps
                    </span>
                    <h3>Inject a schedule disruption to verify budget escalation rules</h3>
                  </div>

                  <button
                    type="button"
                    className={`lp-dark-toggle${disruptionActive ? " is-alert" : " is-on"}`}
                    aria-pressed={disruptionActive}
                    onClick={() => {
                      pauseForManualControl();
                      setDisruptionActive((prev) => !prev);
                    }}
                  >
                    <AlertTriangle size={13} aria-hidden="true" />
                    <span>{disruptionActive ? "Disruption injected (+6h delay)" : "Schedule nominal"}</span>
                  </button>
                </div>

                {/* Animated 3-Step Signal Pipeline */}
                <div className="lp-recovery-flow" aria-hidden="true">
                  <div className={`lp-recovery-flow-node${disruptionActive ? " is-alert-node" : ""}`}>
                    <span>01 · Telemetry Trigger</span>
                    <strong>{disruptionActive ? "Storm Delay (+6h)" : "Nominal Feed"}</strong>
                    <div className="lp-flow-conduit">
                      <span className="lp-flow-pulse" />
                    </div>
                  </div>
                  <div className="lp-recovery-flow-node">
                    <span>02 · Backup Quote</span>
                    <strong>${recoveryQuoteUsd.toLocaleString("en-US")}</strong>
                    <div className="lp-flow-conduit">
                      <span className="lp-flow-pulse is-delayed" />
                    </div>
                  </div>
                  <div className={`lp-recovery-flow-node${recoveryApproved ? " is-ok" : " is-held"}`}>
                    <span>03 · Policy Gate</span>
                    <strong>{recoveryApproved ? "Auto-Awarded" : "Human Escalation"}</strong>
                  </div>
                </div>

                <div className="lp-recovery-grid">
                  <div className="lp-recovery-control">
                    <div className="lp-recovery-slider-head">
                      <label htmlFor="hero-spend-cap">
                        <SlidersHorizontal size={13} aria-hidden="true" />
                        Autonomous Spend Ceiling
                      </label>
                      <strong>${spendCap.toLocaleString("en-US")}</strong>
                    </div>
                    <input
                      id="hero-spend-cap"
                      type="range"
                      min={2500}
                      max={6000}
                      step={250}
                      value={spendCap}
                      onChange={(e) => {
                        pauseForManualControl();
                        setSpendCap(Number(e.target.value));
                      }}
                      className="lp-dark-range"
                    />
                    <div className="lp-cap-meter" aria-hidden="true">
                      <motion.div
                        className={`lp-cap-meter-quote${recoveryApproved ? " is-ok" : " is-held"}`}
                        initial={false}
                        animate={{ width: `${capUtilizationPct}%` }}
                        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      />
                      <div className="lp-cap-meter-threshold" style={{ left: `${capLinePct}%` }} />
                    </div>
                    <div className="lp-recovery-bounds">
                      <span>$2,500 strict</span>
                      <span>Quote: ${recoveryQuoteUsd.toLocaleString("en-US")}</span>
                      <span>$6,000 flexible</span>
                    </div>

                    {/* Quick Ceiling Presets */}
                    <div className="lp-cap-presets" role="group" aria-label="Spend cap presets">
                      {[
                        { label: "Strict $3,500", value: 3500 },
                        { label: "Standard $4,800", value: 4800 },
                        { label: "Enterprise $5,500", value: 5500 },
                      ].map((preset) => (
                        <button
                          key={preset.value}
                          type="button"
                          className={`lp-cap-preset-btn${spendCap === preset.value ? " is-active" : ""}`}
                          onClick={() => {
                            pauseForManualControl();
                            setSpendCap(preset.value);
                          }}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className={`lp-recovery-verdict${recoveryApproved ? " is-approved" : " is-held"}`}
                    role="status"
                  >
                    <div className="lp-recovery-verdict-top">
                      <div className="lp-recovery-verdict-head">
                        {recoveryApproved ? (
                          <CheckCircle2 size={16} aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={16} aria-hidden="true" />
                        )}
                        <strong>
                          {recoveryApproved
                            ? "Auto-Approved Within Policy"
                            : "Paused for Operator Approval"}
                        </strong>
                      </div>
                      <span className={`lp-recovery-badge${recoveryApproved ? " is-ok" : " is-held"}`}>
                        {recoveryApproved
                          ? `+$${recoveryDeltaUsd.toLocaleString("en-US")} headroom`
                          : `-$${Math.abs(recoveryDeltaUsd).toLocaleString("en-US")} over cap`}
                      </span>
                    </div>

                    <p>
                      {recoveryApproved
                        ? `Recovery tender ($${recoveryQuoteUsd.toLocaleString("en-US")}) clears the $${spendCap.toLocaleString("en-US")} policy cap. Backup carrier booked and consignee ETA updated automatically.`
                        : `Expedited backup quote ($${recoveryQuoteUsd.toLocaleString("en-US")}) exceeds your $${spendCap.toLocaleString("en-US")} autonomous ceiling by $${(recoveryQuoteUsd - spendCap).toLocaleString("en-US")}. Tender held safely for one-tap review.`}
                    </p>

                    <div className="lp-recovery-receipt">
                      <div>
                        <CheckCircle2 size={12} aria-hidden="true" />
                        <span>Policy v4.2 evaluated in 14ms</span>
                      </div>
                      <div>
                        {recoveryApproved ? (
                          <Zap size={12} aria-hidden="true" />
                        ) : (
                          <Lock size={12} aria-hidden="true" />
                        )}
                        <span>
                          {recoveryApproved
                            ? "EDI 204 auto-dispatched · Audit ID #APR-9042"
                            : "Escalation queued for Shift Lead · Zero unapproved spend"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ) : null}

            {activeTab === "dispatch" ? (
              <motion.div
                key="dispatch"
                id="lp-panel-dispatch"
                role="tabpanel"
                aria-labelledby="lp-tab-dispatch"
                className="lp-stage-panel"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="lp-stage-toolbar">
                  <div className="lp-stage-title-group">
                    <span className="lp-stage-kicker">
                      <MessageSquare size={13} aria-hidden="true" />
                      Omnichannel Dispatch · Grounded in Persisted Shipment State
                    </span>
                    <h3>Inspect live exception logging and customer ETA synchronization</h3>
                  </div>

                  <div className="lp-seg-group" role="group" aria-label="Messaging channel">
                    {(Object.keys(CHANNEL_TRANSCRIPTS) as ChannelId[]).map((ch) => (
                      <button
                        key={ch}
                        type="button"
                        className={`lp-seg-btn${activeChannel === ch ? " is-active" : ""}`}
                        onClick={() => {
                          pauseForManualControl();
                          setActiveChannel(ch);
                          setActivePromptIdx(0);
                        }}
                      >
                        {CHANNEL_TRANSCRIPTS[ch].label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="lp-dispatch-grid">
                  <div className="lp-dispatch-prompts">
                    <div className="lp-dispatch-channel-meta">
                      <strong>{channelData.handle}</strong>
                      <span>{channelData.protocol}</span>
                    </div>
                    <div className="lp-dispatch-prompt-list">
                      {channelData.prompts.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`lp-dispatch-prompt-btn${activePromptIdx === idx ? " is-active" : ""}`}
                          onClick={() => {
                            pauseForManualControl();
                            setActivePromptIdx(idx);
                          }}
                        >
                          <span>{item.buttonLabel}</span>
                          <ArrowRight size={13} aria-hidden="true" />
                        </button>
                      ))}
                    </div>

                    <div className="lp-dispatch-telemetry-card">
                      <div className="lp-dispatch-telemetry-head">
                        <Activity size={12} aria-hidden="true" />
                        <span>Live State Binding</span>
                      </div>
                      <p>
                        Every reply is hydrated directly from tenant-isolated PostgreSQL shipment state—never
                        invented.
                      </p>
                    </div>
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={`${activeChannel}-${activePromptIdx}`}
                      className="lp-dispatch-thread"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.18 }}
                    >
                      <div className="lp-dispatch-msg is-inbound">
                        <div className="lp-dispatch-msg-head">
                          <span>Inbound · {channelData.inboundLabel}</span>
                          <time>{currentPrompt.timestamp}</time>
                        </div>
                        <code>{currentPrompt.userMessage}</code>
                      </div>

                      <div className="lp-dispatch-msg is-reply">
                        <div className="lp-dispatch-msg-head">
                          <span className="lp-dispatch-agent-label">
                            <Sparkles size={12} aria-hidden="true" />
                            LogisOps Autonomous Agent
                          </span>
                          <span className="lp-dispatch-latency">{currentPrompt.latencyMs}ms</span>
                        </div>

                        {dispatchPhase === "typing" ? (
                          <div className="lp-dispatch-typing" aria-live="polite">
                            <span>Querying persisted shipment state</span>
                            <span className="lp-typing-dots" aria-hidden="true">
                              <i />
                              <i />
                              <i />
                            </span>
                          </div>
                        ) : (
                          <p>
                            {currentPrompt.reply.slice(0, revealedChars)}
                            {dispatchPhase === "streaming" ? (
                              <span className="lp-stream-cursor" aria-hidden="true" />
                            ) : null}
                          </p>
                        )}

                        <div className="lp-dispatch-payload">
                          <div className="lp-dispatch-payload-head">
                            <Terminal size={11} aria-hidden="true" />
                            <span>Committed Event Payload</span>
                          </div>
                          <code>{currentPrompt.payloadPreview}</code>
                        </div>

                        <div className="lp-dispatch-audit">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          <span>{currentPrompt.auditAction}</span>
                        </div>
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
