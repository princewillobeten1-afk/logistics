"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  classifyVoiceMediaError,
  computeAudioLevel,
  float32ToPcm16Base64,
  getAudioConstraintCandidates,
  isOverconstrainedMediaError,
  LIVE_INPUT_SAMPLE_RATE,
  LIVE_OUTPUT_SAMPLE_RATE,
  LIVE_VOICES,
  normalizeLiveVoice,
  pcm16Base64ToFloat32,
  type LiveServerPacket,
  type LiveVoiceName,
} from "@/lib/live-audio";
import type {
  TwilioVoiceConfigPublic,
  VoiceAutomationRuleDTO,
  VoiceCallDirection,
  VoiceCallDTO,
  VoicePartyRole,
  VoiceTranscriptTurn,
} from "@/lib/voice-agent";

export interface VoiceShipmentOption {
  id: string;
  reference: string;
  state: string;
  customerRef: string | null;
  originCity: string;
  destinationCity: string;
  originContactName: string | null;
  originContactPhone: string | null;
  destinationContactName: string | null;
  destinationContactPhone: string | null;
}

export interface VoiceWarehouseOption {
  id: string;
  code: string;
  name: string;
  city: string;
  country: string;
  active: boolean;
}

export interface VoiceAgentPrefill {
  shipment?: string;
  warehouse?: string;
  party?: string;
  direction?: string;
  name?: string;
  phone?: string;
  objective?: string;
  tab?: string;
}

interface VoiceAgentWorkspaceProps {
  initialCalls: VoiceCallDTO[];
  initialRules: VoiceAutomationRuleDTO[];
  initialTwilio: TwilioVoiceConfigPublic;
  initialWebhooks: { voiceUrl: string; statusUrl: string } | null;
  shipments: VoiceShipmentOption[];
  warehouses: VoiceWarehouseOption[];
  canOperate: boolean;
  canApprove: boolean;
  isAdmin: boolean;
  prefill?: VoiceAgentPrefill;
}

type ActiveTab = "studio" | "queue" | "triggers" | "twilio";

const PARTY_OPTIONS: Array<{ id: VoicePartyRole; label: string; hint: string }> = [
  { id: "WAREHOUSE", label: "Warehouse", hint: "Dock slot, receiving & unloading" },
  { id: "SUPPLIER", label: "Supplier", hint: "Stock staging & pickup readiness" },
  { id: "CUSTOMER", label: "Customer", hint: "ETA advisory (privacy-filtered)" },
  { id: "CARRIER", label: "Carrier", hint: "Corridor progress & detention" },
  { id: "DRIVER", label: "Driver", hint: "Hands-free live arrival check" },
];

function defaultObjectiveFor(
  partyRole: VoicePartyRole,
  shipmentRef: string,
  warehouseCode: string,
): string {
  const refPart = shipmentRef ? ` for shipment ${shipmentRef}` : "";
  const whPart = warehouseCode ? ` at warehouse ${warehouseCode}` : "";
  switch (partyRole) {
    case "WAREHOUSE":
      return `Confirm receiving dock bay assignment, unloading slot, and handling readiness${refPart}${whPart}.`;
    case "SUPPLIER":
      return `Verify goods are packed, labeled, and staged for carrier pickup${refPart} and confirm pickup gate.`;
    case "CUSTOMER":
      return `Share live delivery status and confirm receiving window${refPart} using customer-safe details only.`;
    case "CARRIER":
      return `Confirm current corridor position, revised arrival ETA, and any dwell or border risks${refPart}.`;
    case "DRIVER":
      return `Quick hands-free check on current location, arrival ETA, and dock status${refPart}.`;
  }
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function statusToneClass(status: VoiceCallDTO["status"]): string {
  switch (status) {
    case "COMPLETED":
      return "text-[var(--ok)]";
    case "AWAITING_APPROVAL":
    case "QUEUED":
    case "DIALING":
      return "text-[var(--warn)]";
    case "IN_PROGRESS":
      return "text-[var(--accent)]";
    case "FAILED":
    case "REJECTED":
      return "text-[var(--crit)]";
    default:
      return "text-[var(--ink-2)]";
  }
}

function formatStatusLabel(status: VoiceCallDTO["status"]): string {
  switch (status) {
    case "AWAITING_APPROVAL":
      return "Awaiting approval";
    case "IN_PROGRESS":
      return "In progress";
    case "COMPLETED":
      return "Completed";
    case "DIALING":
      return "Dialing";
    case "QUEUED":
      return "Queued";
    case "FAILED":
      return "Failed";
    case "REJECTED":
      return "Rejected";
    default:
      return status;
  }
}

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function VoiceAgentWorkspace({
  initialCalls,
  initialRules,
  initialTwilio,
  initialWebhooks,
  shipments,
  warehouses,
  canOperate,
  canApprove,
  isAdmin,
  prefill,
}: VoiceAgentWorkspaceProps) {
  const initialTab: ActiveTab =
    prefill?.tab === "queue" ||
    prefill?.tab === "triggers" ||
    prefill?.tab === "twilio"
      ? prefill.tab
      : "studio";

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab);
  const [calls, setCalls] = useState<VoiceCallDTO[]>(initialCalls);
  const [rules, setRules] = useState<VoiceAutomationRuleDTO[]>(initialRules);
  const [twilioConfig, setTwilioConfig] =
    useState<TwilioVoiceConfigPublic>(initialTwilio);
  const [webhooks, setWebhooks] = useState(initialWebhooks);

  // Studio form state (pre-filled from URL query params when coming from Shipments/Warehouses)
  const initialParty = (
    PARTY_OPTIONS.some((p) => p.id === prefill?.party?.toUpperCase())
      ? prefill!.party!.toUpperCase()
      : "WAREHOUSE"
  ) as VoicePartyRole;
  const initialDirection: VoiceCallDirection =
    prefill?.direction?.toUpperCase() === "INBOUND" ? "INBOUND" : "OUTBOUND";
  const initialShipmentRef = prefill?.shipment?.toUpperCase() ?? shipments[0]?.reference ?? "";
  const initialWarehouseCode = prefill?.warehouse?.toUpperCase() ?? "";

  const [direction, setDirection] = useState<VoiceCallDirection>(initialDirection);
  const [partyRole, setPartyRole] = useState<VoicePartyRole>(initialParty);
  const [shipmentRef, setShipmentRef] = useState<string>(initialShipmentRef);
  const [warehouseCode, setWarehouseCode] = useState<string>(initialWarehouseCode);
  const [counterpartyName, setCounterpartyName] = useState<string>(
    prefill?.name ||
      (initialWarehouseCode
        ? warehouses.find((w) => w.code === initialWarehouseCode)?.name ??
          `Warehouse ${initialWarehouseCode}`
        : initialParty === "WAREHOUSE"
          ? warehouses[0]?.name || "Destination Receiving Dock"
          : "Supply Chain Desk"),
  );
  const [phoneNumber, setPhoneNumber] = useState<string>(prefill?.phone ?? "");
  const [objective, setObjective] = useState<string>(
    prefill?.objective ||
      defaultObjectiveFor(initialParty, initialShipmentRef, initialWarehouseCode),
  );
  const [voiceName, setVoiceName] = useState<LiveVoiceName>(
    normalizeLiveVoice(initialTwilio.defaultVoice),
  );

  // Live Studio audio & WebSocket session state
  const [liveStatus, setLiveStatus] = useState<
    "idle" | "connecting" | "live" | "finalizing"
  >("idle");
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [textModeOnly, setTextModeOnly] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState<VoiceTranscriptTurn[]>([]);
  const [textTurnInput, setTextTurnInput] = useState("");
  const [studioNotice, setStudioNotice] = useState<{
    tone: "ok" | "warn" | "error";
    text: string;
    details?: string[];
  } | null>(null);

  // Queue filters & expansion
  const [queueSearch, setQueueSearch] = useState("");
  const [queueDirection, setQueueDirection] = useState<"ALL" | VoiceCallDirection>("ALL");
  const [queueParty, setQueueParty] = useState<"ALL" | VoicePartyRole>("ALL");
  const [queueStatus, setQueueStatus] = useState<string>("ALL");
  const [expandedCallId, setExpandedCallId] = useState<string | null>(
    initialCalls[0]?.id ?? null,
  );
  const [busyCallId, setBusyCallId] = useState<string | null>(null);

  // Autonomous scan & triggers state
  const [scanning, setScanning] = useState(false);
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);

  // Twilio admin form state
  const [twilioSid, setTwilioSid] = useState("");
  const [twilioAuthToken, setTwilioAuthToken] = useState("");
  const [twilioFrom, setTwilioFrom] = useState(initialTwilio.fromNumber ?? "");
  const [twilioDefaultVoice, setTwilioDefaultVoice] = useState<LiveVoiceName>(
    initialTwilio.defaultVoice,
  );
  const [twilioBusy, setTwilioBusy] = useState(false);
  const [twilioFeedback, setTwilioFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [testDialNumber, setTestDialNumber] = useState("");
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Stable refs for audio & WS callbacks (prevents stale closures)
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const mutedRef = useRef(false);
  const transcriptRef = useRef<VoiceTranscriptTurn[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedRef = useRef(0);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    transcriptRef.current = liveTranscript;
  }, [liveTranscript]);

  const metrics = useMemo(
    () => ({
      activeOrQueued: calls.filter((c) =>
        ["QUEUED", "DIALING", "IN_PROGRESS"].includes(c.status),
      ).length,
      completedTotal: calls.filter((c) => c.status === "COMPLETED").length,
      awaitingApproval: calls.filter((c) => c.status === "AWAITING_APPROVAL").length,
      autoUpdatesApplied: calls.reduce((acc, c) => acc + c.appliedUpdates.length, 0),
    }),
    [calls],
  );

  const refreshAll = useCallback(async () => {
    try {
      const res = await fetch("/api/voice-agent/calls", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        calls?: VoiceCallDTO[];
        rules?: VoiceAutomationRuleDTO[];
        twilio?: TwilioVoiceConfigPublic;
      };
      if (Array.isArray(data.calls)) setCalls(data.calls);
      if (Array.isArray(data.rules)) setRules(data.rules);
      if (data.twilio) setTwilioConfig(data.twilio);
    } catch {
      // Ignore transient refresh failure
    }
  }, []);

  const stopAudioAndWs = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    nextPlayTimeRef.current = 0;
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioAndWs();
    };
  }, [stopAudioAndWs]);

  const appendLiveTurn = useCallback(
    (speaker: VoiceTranscriptTurn["speaker"], text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setLiveTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.speaker === speaker && speaker !== "system") {
          const merged = `${last.text} ${clean}`.replace(/\s+/g, " ").trim();
          const next = [...prev.slice(0, -1), { ...last, text: merged }];
          transcriptRef.current = next;
          return next;
        }
        const next = [
          ...prev,
          { speaker, text: clean, at: new Date().toISOString() },
        ];
        transcriptRef.current = next;
        return next;
      });
    },
    [],
  );

  const playPcm24k = useCallback((base64Audio: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    const float32 = pcm16Base64ToFloat32(base64Audio);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, LIVE_OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(new Float32Array(float32), 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    source.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
    setAudioLevel(computeAudioLevel(float32));
  }, []);

  function handleRoleChange(nextRole: VoicePartyRole) {
    setPartyRole(nextRole);
    const matchedShip = shipments.find((s) => s.reference === shipmentRef);
    const matchedWh = warehouses.find((w) => w.code === warehouseCode);
    if (nextRole === "WAREHOUSE") {
      setCounterpartyName(
        matchedWh?.name ||
          (matchedShip?.destinationCity
            ? `${matchedShip.destinationCity} Receiving Warehouse`
            : warehouses[0]?.name || "Receiving Warehouse Desk"),
      );
      if (matchedShip?.destinationContactPhone) {
        setPhoneNumber(matchedShip.destinationContactPhone);
      }
    } else if (nextRole === "SUPPLIER") {
      setCounterpartyName(
        matchedShip?.originContactName ||
          (matchedShip?.originCity
            ? `${matchedShip.originCity} Supplier Dispatch`
            : "Supplier Shipping Desk"),
      );
      if (matchedShip?.originContactPhone) {
        setPhoneNumber(matchedShip.originContactPhone);
      }
    } else if (nextRole === "CUSTOMER") {
      setCounterpartyName(
        matchedShip?.customerRef ||
          matchedShip?.destinationContactName ||
          "Customer Receiving Contact",
      );
      if (matchedShip?.destinationContactPhone) {
        setPhoneNumber(matchedShip.destinationContactPhone);
      }
    } else if (nextRole === "CARRIER") {
      setCounterpartyName("Carrier Dispatch Desk");
    } else {
      setCounterpartyName("Assigned Corridor Driver");
    }
    setObjective(defaultObjectiveFor(nextRole, shipmentRef, warehouseCode));
  }

  function handleShipmentChange(nextRef: string) {
    setShipmentRef(nextRef);
    const s = shipments.find((item) => item.reference === nextRef);
    if (s) {
      if (partyRole === "SUPPLIER" && s.originContactName) {
        setCounterpartyName(s.originContactName);
        if (s.originContactPhone) setPhoneNumber(s.originContactPhone);
      } else if (partyRole === "CUSTOMER" && s.customerRef) {
        setCounterpartyName(s.customerRef);
        if (s.destinationContactPhone) setPhoneNumber(s.destinationContactPhone);
      } else if (partyRole === "WAREHOUSE" && s.destinationCity) {
        setCounterpartyName(`${s.destinationCity} Receiving Warehouse`);
        if (s.destinationContactPhone) setPhoneNumber(s.destinationContactPhone);
      }
    }
    setObjective(defaultObjectiveFor(partyRole, nextRef, warehouseCode));
  }

  function handleWarehouseChange(nextCode: string) {
    setWarehouseCode(nextCode);
    const w = warehouses.find((item) => item.code === nextCode);
    if (w && partyRole === "WAREHOUSE") {
      setCounterpartyName(`${w.name} (${w.code})`);
    }
    setObjective(defaultObjectiveFor(partyRole, shipmentRef, nextCode));
  }

  async function startLiveStudioCall() {
    if (!canOperate) return;
    setStudioNotice(null);
    setLiveStatus("connecting");
    setElapsedSec(0);
    elapsedRef.current = 0;
    setLiveTranscript([]);
    transcriptRef.current = [];
    setTextModeOnly(false);

    // 1. Register the call record & enforce routine vs. high-stakes approval policy gate
    let createdCall: VoiceCallDTO;
    try {
      const createRes = await fetch("/api/voice-agent/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          direction,
          partyRole,
          counterpartyName: counterpartyName.trim() || `${partyRole} Desk`,
          phoneNumber: phoneNumber.trim() || null,
          shipmentReference: shipmentRef || null,
          warehouseCode: warehouseCode || null,
          objective:
            objective.trim() ||
            defaultObjectiveFor(partyRole, shipmentRef, warehouseCode),
          triggerSource: "STUDIO",
          transport: "LIVE_STUDIO",
          voiceName,
        }),
      });
      const data = (await createRes.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        error?: string;
      };
      if (!createRes.ok || !data.ok || !data.call) {
        setLiveStatus("idle");
        setStudioNotice({
          tone: "error",
          text: data.error || "Could not initialize voice call.",
        });
        return;
      }
      createdCall = data.call;
      setCalls((prev) => [createdCall, ...prev.filter((c) => c.id !== createdCall.id)]);

      // High-stakes guardrail paused this call for operator approval!
      if (createdCall.status === "AWAITING_APPROVAL") {
        setLiveStatus("idle");
        setStudioNotice({
          tone: "warn",
          text:
            createdCall.policyReason ||
            "High-stakes call paused for operator approval before dialing.",
          details: [
            `Call ID ${createdCall.id} queued in Approvals & Call Queue.`,
            "Approve it in Call Queue & Logs to authorize dialing.",
          ],
        });
        setExpandedCallId(createdCall.id);
        return;
      }
    } catch {
      setLiveStatus("idle");
      setStudioNotice({
        tone: "error",
        text: "Network error while initializing voice call.",
      });
      return;
    }

    setActiveCallId(createdCall.id);
    appendLiveTurn(
      "system",
      `Connected ${createdCall.direction} studio call to ${createdCall.counterpartyName} (${createdCall.partyRole}).`,
    );

    // 2. Open Web Audio contexts & optional microphone capture (falls back cleanly to text mode)
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (AudioCtx) {
      outputCtxRef.current = new AudioCtx({ sampleRate: LIVE_OUTPUT_SAMPLE_RATE });
    }

    let micStream: MediaStream | null = null;
    if (
      typeof navigator !== "undefined" &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    ) {
      let lastErr: unknown = null;
      for (const constraints of getAudioConstraintCandidates()) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
          if (!isOverconstrainedMediaError(err)) break;
        }
      }
      if (!micStream && lastErr) {
        setTextModeOnly(true);
        appendLiveTurn(
          "system",
          classifyVoiceMediaError(lastErr, {
            isSecureContext: window.isSecureContext,
            hasMediaDevices: Boolean(navigator.mediaDevices),
          }),
        );
      }
    } else {
      setTextModeOnly(true);
    }

    // 3. Open authenticated WebSocket to /api/voice-agent/live
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({
      voice: voiceName,
      partyRole,
      direction,
      counterpartyName: createdCall.counterpartyName,
      objective: createdCall.objective,
      ...(shipmentRef ? { shipmentRef } : {}),
      ...(warehouseCode ? { warehouseCode } : {}),
    });
    const ws = new WebSocket(
      `${wsProto}//${window.location.host}/api/voice-agent/live?${params.toString()}`,
    );
    wsRef.current = ws;

    ws.onopen = () => {
      setLiveStatus("live");
      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        setElapsedSec(elapsedRef.current);
      }, 1000);

      if (micStream && AudioCtx) {
        mediaStreamRef.current = micStream;
        const inputCtx = new AudioCtx({ sampleRate: LIVE_INPUT_SAMPLE_RATE });
        inputCtxRef.current = inputCtx;
        const source = inputCtx.createMediaStreamSource(micStream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;
        processor.onaudioprocess = (ev) => {
          if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
          const samples = ev.inputBuffer.getChannelData(0);
          setAudioLevel(computeAudioLevel(samples));
          const pcmBase64 = float32ToPcm16Base64(samples, inputCtx.sampleRate);
          ws.send(JSON.stringify({ audio: pcmBase64 }));
        };
        source.connect(processor);
        processor.connect(inputCtx.destination);
      }
    };

    ws.onmessage = (event) => {
      let msg: LiveServerPacket;
      try {
        msg = JSON.parse(String(event.data)) as LiveServerPacket;
      } catch {
        return;
      }
      if (msg.type === "ready") {
        // Trigger opening spoken greeting automatically on outbound calls
        if (direction === "OUTBOUND" && ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              text: `The line just connected with ${createdCall.counterpartyName}. Begin the call now with your concise greeting and objective.`,
            }),
          );
        }
      } else if (msg.type === "audio" && msg.audio) {
        playPcm24k(msg.audio);
      } else if (msg.type === "inputTranscript" && msg.text) {
        appendLiveTurn("counterparty", msg.text);
      } else if (msg.type === "outputTranscript" && msg.text) {
        appendLiveTurn("agent", msg.text);
      } else if (msg.type === "interrupted") {
        for (const src of activeSourcesRef.current) {
          try {
            src.stop();
          } catch {
            // ignore
          }
        }
        activeSourcesRef.current.clear();
        nextPlayTimeRef.current = 0;
      } else if (msg.type === "error") {
        appendLiveTurn("system", msg.message);
        setStudioNotice({ tone: "warn", text: msg.message });
      }
    };

    ws.onerror = () => {
      setTextModeOnly(true);
      appendLiveTurn(
        "system",
        "Live audio stream unavailable; you can still type counterparty responses below and finalize outcomes.",
      );
      setLiveStatus("live");
    };

    ws.onclose = () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }

  function sendStudioTextTurn(e: React.FormEvent) {
    e.preventDefault();
    const text = textTurnInput.trim();
    if (!text) return;
    setTextTurnInput("");
    appendLiveTurn("counterparty", text);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ text }));
    } else {
      // Local simulated echo response if WS disconnected so operator can still test full post-call coordination
      appendLiveTurn(
        "agent",
        `Understood — I have noted "${text}" for ${shipmentRef || warehouseCode || counterpartyName} and will sync our planning and warehouse agents now.`,
      );
    }
  }

  async function endAndApplyOutcomes() {
    if (!activeCallId) {
      stopAudioAndWs();
      setLiveStatus("idle");
      return;
    }
    const callId = activeCallId;
    const duration = elapsedRef.current;
    const turns = [...transcriptRef.current];
    stopAudioAndWs();
    setLiveStatus("finalizing");

    try {
      const res = await fetch(
        `/api/voice-agent/calls/${encodeURIComponent(callId)}/complete`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({
            transcript: turns,
            durationSec: duration,
            status: "COMPLETED",
          }),
        },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        error?: string;
      };
      if (res.ok && data.ok && data.call) {
        const finalized = data.call;
        setCalls((prev) => [
          finalized,
          ...prev.filter((c) => c.id !== finalized.id),
        ]);
        setExpandedCallId(finalized.id);
        setStudioNotice({
          tone: "ok",
          text:
            finalized.outcome?.summary ||
            "Call finalized and synced across operations.",
          details: finalized.appliedUpdates,
        });
      } else {
        setStudioNotice({
          tone: "error",
          text: data.error || "Could not finalize call outcomes.",
        });
      }
    } catch {
      setStudioNotice({
        tone: "error",
        text: "Failed to finalize call outcomes.",
      });
    } finally {
      setActiveCallId(null);
      setLiveStatus("idle");
    }
  }

  async function dialTwilioDirectly() {
    if (!canOperate) return;
    setStudioNotice(null);
    if (!phoneNumber.trim()) {
      setStudioNotice({
        tone: "error",
        text: "Enter a destination E.164 phone number (e.g. +14155552671) to place a Twilio call.",
      });
      return;
    }
    try {
      const res = await fetch("/api/voice-agent/calls", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          direction: "OUTBOUND",
          partyRole,
          counterpartyName: counterpartyName.trim() || `${partyRole} Desk`,
          phoneNumber: phoneNumber.trim(),
          shipmentReference: shipmentRef || null,
          warehouseCode: warehouseCode || null,
          objective:
            objective.trim() ||
            defaultObjectiveFor(partyRole, shipmentRef, warehouseCode),
          triggerSource: "MANUAL",
          transport: "TWILIO_PSTN",
          voiceName,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        twilioNote?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.call) {
        setStudioNotice({
          tone: "error",
          text: data.error || "Could not place outbound phone call.",
        });
        return;
      }
      const created = data.call;
      setCalls((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setExpandedCallId(created.id);
      setStudioNotice({
        tone: created.status === "AWAITING_APPROVAL" ? "warn" : "ok",
        text:
          created.status === "AWAITING_APPROVAL"
            ? created.policyReason || "High-stakes call held for approval."
            : data.twilioNote || `Outbound call ${created.id} dispatched.`,
      });
    } catch {
      setStudioNotice({ tone: "error", text: "Network error placing call." });
    }
  }

  async function handleApprovalDecision(
    callId: string,
    action: "approve" | "reject",
  ) {
    setBusyCallId(callId);
    try {
      const res = await fetch(
        `/api/voice-agent/calls/${encodeURIComponent(callId)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest",
          },
          body: JSON.stringify({ action }),
        },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        note?: string;
        error?: string;
      };
      if (res.ok && data.ok && data.call) {
        setCalls((prev) =>
          prev.map((c) => (c.id === data.call!.id ? data.call! : c)),
        );
        setStudioNotice({
          tone: action === "approve" ? "ok" : "warn",
          text: data.note || `Call ${action === "approve" ? "approved" : "rejected"}.`,
        });
      }
    } finally {
      setBusyCallId(null);
    }
  }

  async function handleScanOperations() {
    if (!canOperate) return;
    setScanning(true);
    setScanSummary(null);
    try {
      const res = await fetch("/api/voice-agent/autotrigger", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        scannedShipments?: number;
        scannedWarehouses?: number;
        triggeredCalls?: VoiceCallDTO[];
        skippedExisting?: number;
        error?: string;
      };
      if (res.ok && data.ok) {
        const created = data.triggeredCalls ?? [];
        if (created.length > 0) {
          setCalls((prev) => {
            const ids = new Set(created.map((c) => c.id));
            return [...created, ...prev.filter((c) => !ids.has(c.id))];
          });
          setExpandedCallId(created[0].id);
        }
        setScanSummary(
          `Scanned ${data.scannedShipments ?? 0} shipments and ${data.scannedWarehouses ?? 0} warehouses — dispatched ${created.length} new call${created.length === 1 ? "" : "s"}${
            (data.skippedExisting ?? 0) > 0
              ? ` (${data.skippedExisting} already active or completed)`
              : ""
          }.`,
        );
      } else {
        setScanSummary(data.error || "Scan failed.");
      }
    } catch {
      setScanSummary("Could not complete operations scan.");
    } finally {
      setScanning(false);
    }
  }

  async function handleRuleToggle(
    rule: VoiceAutomationRuleDTO,
    patch: { enabled?: boolean; autonomyMode?: "AUTO_CALL" | "REQUIRE_APPROVAL" },
  ) {
    setSavingRuleKey(rule.ruleKey);
    try {
      const res = await fetch("/api/voice-agent/rules", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({ ruleKey: rule.ruleKey, ...patch }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        rule?: VoiceAutomationRuleDTO;
      };
      if (res.ok && data.ok && data.rule) {
        setRules((prev) =>
          prev.map((r) => (r.ruleKey === data.rule!.ruleKey ? data.rule! : r)),
        );
      }
    } finally {
      setSavingRuleKey(null);
    }
  }

  async function handleSaveTwilio(e: React.FormEvent) {
    e.preventDefault();
    setTwilioBusy(true);
    setTwilioFeedback(null);
    try {
      const res = await fetch("/api/voice-agent/twilio", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          accountSid: twilioSid.trim() || undefined,
          authToken: twilioAuthToken.trim() || undefined,
          fromNumber: twilioFrom.trim() || undefined,
          defaultVoice: twilioDefaultVoice,
          enabled: true,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        config?: TwilioVoiceConfigPublic;
        error?: string;
      };
      if (res.ok && data.ok && data.config) {
        setTwilioConfig(data.config);
        setTwilioAuthToken("");
        setTwilioSid("");
        setTwilioFeedback({
          tone: "ok",
          text: "Twilio Voice bridge credentials sealed and activated.",
        });
        // Fetch refreshed webhooks too
        const metaRes = await fetch("/api/voice-agent/twilio", { cache: "no-store" });
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as {
            webhooks?: { voiceUrl: string; statusUrl: string };
          };
          if (meta.webhooks) setWebhooks(meta.webhooks);
        }
      } else {
        setTwilioFeedback({
          tone: "error",
          text: data.error || "Failed to save Twilio settings.",
        });
      }
    } catch {
      setTwilioFeedback({ tone: "error", text: "Network error saving Twilio settings." });
    } finally {
      setTwilioBusy(false);
    }
  }

  async function handleDisconnectTwilio() {
    setTwilioBusy(true);
    setTwilioFeedback(null);
    try {
      const res = await fetch("/api/voice-agent/twilio", {
        method: "DELETE",
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        config?: TwilioVoiceConfigPublic;
      };
      if (res.ok && data.ok && data.config) {
        setTwilioConfig(data.config);
        setTwilioFrom("");
        setTwilioFeedback({
          tone: "ok",
          text: "Workspace Twilio configuration disconnected. Live Call Studio remains active.",
        });
      }
    } finally {
      setTwilioBusy(false);
    }
  }

  async function handleTwilioTestDial(e: React.FormEvent) {
    e.preventDefault();
    setTwilioBusy(true);
    setTwilioFeedback(null);
    try {
      const res = await fetch("/api/voice-agent/twilio", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          action: "test_dial",
          toNumber: testDialNumber.trim(),
          counterpartyName: "Twilio Test Line",
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        call?: VoiceCallDTO;
        twilioNote?: string;
        error?: string;
      };
      if (res.ok && data.ok && data.call) {
        setCalls((prev) => [data.call!, ...prev.filter((c) => c.id !== data.call!.id)]);
        setTwilioFeedback({
          tone: "ok",
          text: data.twilioNote || `Test call ${data.call.id} initiated.`,
        });
      } else {
        setTwilioFeedback({
          tone: "error",
          text: data.error || "Test call failed.",
        });
      }
    } finally {
      setTwilioBusy(false);
    }
  }

  async function copyText(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const filteredCalls = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return calls.filter((c) => {
      if (queueDirection !== "ALL" && c.direction !== queueDirection) return false;
      if (queueParty !== "ALL" && c.partyRole !== queueParty) return false;
      if (queueStatus !== "ALL" && c.status !== queueStatus) return false;
      if (!q) return true;
      return `${c.id} ${c.counterpartyName} ${c.partyRole} ${c.shipmentReference ?? ""} ${c.warehouseCode ?? ""} ${c.objective} ${c.phoneNumber ?? ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [calls, queueSearch, queueDirection, queueParty, queueStatus]);

  return (
    <div className="space-y-5">
      {/* Header strip */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="page-head !mb-0">
          <h1>Supply Chain Voice Agent</h1>
          <p>
            Autonomous inbound and outbound calling across customers, suppliers,
            warehouses, carriers, and drivers — synced live with planning,
            warehouse, and exception agents.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="btn inline-flex items-center gap-1.5 text-xs"
          >
            <RefreshCw size={13} strokeWidth={1.85} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          {canOperate ? (
            <button
              type="button"
              onClick={() => void handleScanOperations()}
              disabled={scanning}
              className="btn btn-primary inline-flex items-center gap-1.5 text-xs"
            >
              <Sparkles size={13} strokeWidth={1.85} aria-hidden="true" />
              <span>
                {scanning
                  ? "Scanning operations…"
                  : "Scan & dispatch needed calls"}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {scanSummary ? (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs text-[var(--ink)] flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2
              size={14}
              className="text-[var(--ok)] shrink-0"
              aria-hidden="true"
            />
            <span>{scanSummary}</span>
          </span>
          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            className="text-[var(--accent)] font-medium hover:underline shrink-0"
          >
            Inspect queue
          </button>
        </div>
      ) : null}

      {/* Compact 4-tile KPI strip */}
      <dl className="tiles">
        <div className="tile">
          <dt>Active / Queued Calls</dt>
          <dd className="font-mono tabular-nums">{metrics.activeOrQueued}</dd>
          <small>live studio &amp; Twilio bridge</small>
        </div>
        <div className="tile ok">
          <dt>Completed Calls</dt>
          <dd className="font-mono tabular-nums">{metrics.completedTotal}</dd>
          <small>transcripts &amp; outcomes stored</small>
        </div>
        <div className={metrics.awaitingApproval > 0 ? "tile warn" : "tile"}>
          <dt>Awaiting Approval</dt>
          <dd className="font-mono tabular-nums">{metrics.awaitingApproval}</dd>
          <small>high-stakes outbound gate</small>
        </div>
        <div className="tile">
          <dt>Auto-Applied Updates</dt>
          <dd className="font-mono tabular-nums">{metrics.autoUpdatesApplied}</dd>
          <small>milestones &amp; agent handoffs</small>
        </div>
      </dl>

      {/* Segmented workspace tab bar */}
      <div
        role="tablist"
        aria-label="Voice Agent workspaces"
        className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] pb-2"
      >
        {(
          [
            {
              id: "studio",
              label: "Live Call Studio",
              icon: <Radio size={14} strokeWidth={1.85} aria-hidden="true" />,
            },
            {
              id: "queue",
              label: `Call Queue & Logs (${calls.length})`,
              icon: <PhoneCall size={14} strokeWidth={1.85} aria-hidden="true" />,
            },
            {
              id: "triggers",
              label: "Triggers & Guardrails",
              icon: <Sliders size={14} strokeWidth={1.85} aria-hidden="true" />,
            },
            {
              id: "twilio",
              label: "Twilio Phone Bridge",
              icon: <Phone size={14} strokeWidth={1.85} aria-hidden="true" />,
            },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "bg-[var(--accent)] text-white"
                  : "text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        {activeTab === "studio" ? (
          <motion.div
            key="studio"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            {/* Left column: Call Configuration */}
            <section className="lg:col-span-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Call Setup &amp; Context
                  </h2>
                  <p className="text-xs text-[var(--ink-3)]">
                    Auto-calls routine checks · approval-gates high-stakes objectives
                  </p>
                </div>
                <span className="font-mono text-[11px] text-[var(--ink-3)]">
                  {twilioConfig.configured ? "Twilio + Studio" : "Studio ready"}
                </span>
              </div>

              {/* Direction toggle */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium uppercase tracking-wider text-[var(--ink-3)]">
                  Call Direction
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={liveStatus !== "idle"}
                    onClick={() => setDirection("OUTBOUND")}
                    className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                      direction === "OUTBOUND"
                        ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
                        : "border-[var(--border)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    <PhoneOutgoing size={13} aria-hidden="true" />
                    <span>Outbound Call</span>
                  </button>
                  <button
                    type="button"
                    disabled={liveStatus !== "idle"}
                    onClick={() => setDirection("INBOUND")}
                    className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-xs font-medium transition-colors ${
                      direction === "INBOUND"
                        ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
                        : "border-[var(--border)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    <PhoneIncoming size={13} aria-hidden="true" />
                    <span>Inbound Call</span>
                  </button>
                </div>
              </div>

              {/* Party Role selector */}
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium uppercase tracking-wider text-[var(--ink-3)]">
                  Counterparty Role
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {PARTY_OPTIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={liveStatus !== "idle"}
                      onClick={() => handleRoleChange(p.id)}
                      className={`rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors ${
                        partyRole === p.id
                          ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)] font-medium"
                          : "border-[var(--border)] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--ink-3)]">
                  {PARTY_OPTIONS.find((p) => p.id === partyRole)?.hint}
                </p>
              </div>

              {/* Linked Shipment & Warehouse */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Linked Shipment
                  </span>
                  <select
                    value={shipmentRef}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => handleShipmentChange(e.target.value)}
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)] font-mono"
                  >
                    <option value="">None</option>
                    {shipments.map((s) => (
                      <option key={s.id} value={s.reference}>
                        {s.reference} · {s.state}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Linked Warehouse
                  </span>
                  <select
                    value={warehouseCode}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => handleWarehouseChange(e.target.value)}
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)] font-mono"
                  >
                    <option value="">None</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.code}>
                        {w.code} · {w.city || w.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Counterparty Name & Phone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Counterparty Name
                  </span>
                  <input
                    type="text"
                    value={counterpartyName}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => setCounterpartyName(e.target.value)}
                    placeholder="e.g. Lagos North Hub Desk"
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                  />
                </label>

                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Phone Number (optional E.164)
                  </span>
                  <input
                    type="tel"
                    value={phoneNumber}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+14155552671"
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)] font-mono"
                  />
                </label>
              </div>

              {/* Voice & Objective */}
              <div className="space-y-3">
                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Voice Persona
                  </span>
                  <select
                    value={voiceName}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) =>
                      setVoiceName(normalizeLiveVoice(e.target.value))
                    }
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                  >
                    {LIVE_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.tone}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 block">
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Call Objective
                  </span>
                  <textarea
                    rows={3}
                    value={objective}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => setObjective(e.target.value)}
                    placeholder="Describe what the Voice Agent should confirm or resolve..."
                    className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)] resize-none"
                  />
                </label>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {liveStatus === "idle" ? (
                  <>
                    <button
                      type="button"
                      disabled={!canOperate}
                      onClick={() => void startLiveStudioCall()}
                      className="btn btn-primary inline-flex items-center gap-1.5 text-xs flex-1 justify-center"
                    >
                      <PhoneCall size={14} strokeWidth={1.85} aria-hidden="true" />
                      <span>Start Live Voice Call</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canOperate || !phoneNumber.trim()}
                      onClick={() => void dialTwilioDirectly()}
                      title={
                        phoneNumber.trim()
                          ? "Place outbound phone call via Twilio bridge"
                          : "Enter an E.164 phone number to place a real phone call"
                      }
                      className="btn inline-flex items-center gap-1.5 text-xs"
                    >
                      <PhoneForwarded size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>Dial Phone (Twilio)</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={liveStatus === "finalizing"}
                    onClick={() => void endAndApplyOutcomes()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[var(--crit)] px-3.5 py-2 text-xs font-medium text-white hover:opacity-90 flex-1"
                  >
                    <PhoneOff size={14} strokeWidth={1.85} aria-hidden="true" />
                    <span>
                      {liveStatus === "finalizing"
                        ? "Extracting outcomes & syncing agents…"
                        : "End Call & Apply Outcomes"}
                    </span>
                  </button>
                )}
              </div>
            </section>

            {/* Right column: Live Call Monitor & Transcript */}
            <section className="lg:col-span-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] flex flex-col min-h-[440px]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Volume2
                    size={16}
                    className={
                      liveStatus === "live"
                        ? "text-[var(--accent)]"
                        : "text-[var(--ink-3)]"
                    }
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                      {liveStatus === "live"
                        ? `Live Call · ${counterpartyName}`
                        : liveStatus === "connecting"
                          ? "Connecting Live Audio…"
                          : liveStatus === "finalizing"
                            ? "Finalizing & Syncing Agents…"
                            : "Live Call Monitor & Transcript"}
                    </h2>
                    <p className="text-[11px] text-[var(--ink-3)] font-mono tabular-nums">
                      {direction} · {partyRole}
                      {shipmentRef ? ` · ${shipmentRef}` : ""}
                      {warehouseCode ? ` · ${warehouseCode}` : ""}
                      {liveStatus === "live" ? ` · ${formatDuration(elapsedSec)}` : ""}
                    </p>
                  </div>
                </div>

                {liveStatus === "live" ? (
                  <div className="flex items-center gap-2">
                    {/* Real PCM amplitude bar meter (zero decorative pulsing when idle) */}
                    <div
                      className="flex items-end gap-0.5 h-5 w-16 px-1"
                      aria-label="Live audio level"
                    >
                      {[0.25, 0.55, 0.9, 0.7, 0.4, 0.8, 0.5].map((scale, idx) => (
                        <span
                          key={idx}
                          className="flex-1 rounded-sm bg-[var(--accent)] transition-all duration-75"
                          style={{
                            height: `${Math.max(18, Math.min(100, Math.round(audioLevel * 100 * scale)))}%`,
                          }}
                        />
                      ))}
                    </div>
                    {!textModeOnly ? (
                      <button
                        type="button"
                        onClick={() => setMuted((m) => !m)}
                        className="btn inline-flex items-center gap-1 text-xs"
                        aria-pressed={muted}
                      >
                        {muted ? (
                          <>
                            <MicOff size={13} aria-hidden="true" />
                            <span>Muted</span>
                          </>
                        ) : (
                          <>
                            <Mic size={13} aria-hidden="true" />
                            <span>Live Mic</span>
                          </>
                        )}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {studioNotice ? (
                <div
                  className={`mx-4 mt-3 rounded-md border px-3 py-2 text-xs ${
                    studioNotice.tone === "ok"
                      ? "border-[var(--ok)]/40 bg-[var(--ok)]/5 text-[var(--ink)]"
                      : studioNotice.tone === "warn"
                        ? "border-[var(--warn)]/40 bg-[var(--warn)]/5 text-[var(--ink)]"
                        : "border-[var(--crit)]/40 bg-[var(--crit)]/5 text-[var(--crit)]"
                  }`}
                >
                  <p className="font-medium">{studioNotice.text}</p>
                  {studioNotice.details && studioNotice.details.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-[11px] text-[var(--ink-2)] list-disc pl-4">
                      {studioNotice.details.map((d, idx) => (
                        <li key={idx}>{d}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {/* Transcript body */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5 max-h-[380px]">
                {liveTranscript.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
                    <PhoneCall
                      size={26}
                      strokeWidth={1.5}
                      className="text-[var(--ink-3)] mb-2"
                      aria-hidden="true"
                    />
                    <p className="text-sm font-medium text-[var(--ink)]">
                      Ready to handle inbound or outbound supply chain calls
                    </p>
                    <p className="text-xs text-[var(--ink-3)] max-w-md mt-1">
                      Select a counterparty (warehouse, supplier, customer, or
                      carrier), link a shipment or facility, and start a live
                      two-way voice call. Ending the call automatically updates
                      shipment milestones and dispatches follow-up agents.
                    </p>
                  </div>
                ) : (
                  liveTranscript.map((turn, idx) => (
                    <div
                      key={`${turn.at}-${idx}`}
                      className={`rounded-md px-3 py-2 text-xs ${
                        turn.speaker === "system"
                          ? "bg-[var(--surface-2)] text-[var(--ink-3)] font-mono text-[11px]"
                          : turn.speaker === "agent"
                            ? "border border-[var(--accent)]/25 bg-[var(--accent)]/5 text-[var(--ink)]"
                            : "border border-[var(--border)] bg-[var(--ground)] text-[var(--ink)]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                          {turn.speaker === "agent"
                            ? "Voice Agent"
                            : turn.speaker === "counterparty"
                              ? `${counterpartyName} (${partyRole})`
                              : "System"}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--ink-3)] tabular-nums">
                          {formatShortTime(turn.at)}
                        </span>
                      </div>
                      <p className="leading-relaxed">{turn.text}</p>
                    </div>
                  ))
                )}
              </div>

              {/* Text-turn fallback bar during live session */}
              <form
                onSubmit={sendStudioTextTurn}
                className="border-t border-[var(--border)] px-3 py-2.5 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={textTurnInput}
                  disabled={liveStatus !== "live"}
                  onChange={(e) => setTextTurnInput(e.target.value)}
                  placeholder={
                    liveStatus === "live"
                      ? "Type a counterparty response (or speak into your microphone)…"
                      : "Start a live call to stream voice or send text turns…"
                  }
                  className="flex-1 rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={liveStatus !== "live" || !textTurnInput.trim()}
                  className="btn inline-flex items-center gap-1 text-xs disabled:opacity-50"
                >
                  <Send size={13} aria-hidden="true" />
                  <span>Send</span>
                </button>
              </form>
            </section>
          </motion.div>
        ) : null}

        {activeTab === "queue" ? (
          <motion.div
            key="queue"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
          >
            {/* Filters bar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-3">
              <input
                type="search"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Search counterparty, shipment ref, warehouse, or objective…"
                className="flex-1 min-w-[200px] rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
              />
              <select
                value={queueDirection}
                onChange={(e) =>
                  setQueueDirection(e.target.value as "ALL" | VoiceCallDirection)
                }
                aria-label="Filter by direction"
                className="rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
              >
                <option value="ALL">All directions</option>
                <option value="OUTBOUND">Outbound</option>
                <option value="INBOUND">Inbound</option>
              </select>
              <select
                value={queueParty}
                onChange={(e) =>
                  setQueueParty(e.target.value as "ALL" | VoicePartyRole)
                }
                aria-label="Filter by party role"
                className="rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
              >
                <option value="ALL">All parties</option>
                {PARTY_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <select
                value={queueStatus}
                onChange={(e) => setQueueStatus(e.target.value)}
                aria-label="Filter by status"
                className="rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
              >
                <option value="ALL">All statuses</option>
                <option value="AWAITING_APPROVAL">Awaiting approval</option>
                <option value="QUEUED">Queued</option>
                <option value="DIALING">Dialing</option>
                <option value="IN_PROGRESS">In progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="REJECTED">Rejected</option>
                <option value="FAILED">Failed</option>
              </select>
            </div>

            {filteredCalls.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-[var(--ink)]">
                  No voice calls match your filter
                </p>
                <p className="text-xs text-[var(--ink-3)] mt-1">
                  Start a call in Live Call Studio or click Scan &amp; dispatch
                  needed calls to trigger autonomous warehouse and supplier calls.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {filteredCalls.map((call) => {
                  const isOpen = expandedCallId === call.id;
                  return (
                    <div key={call.id} className="bg-[var(--surface)]">
                      <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCallId(isOpen ? null : call.id)
                          }
                          className="flex-1 text-left min-w-0"
                        >
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                            <span className="font-mono text-[11px] text-[var(--ink-3)]">
                              {call.direction}
                            </span>
                            <span aria-hidden="true" className="text-[var(--ink-3)]">
                              ·
                            </span>
                            <span className="font-semibold text-[var(--ink)]">
                              {call.counterpartyName}
                            </span>
                            <span aria-hidden="true" className="text-[var(--ink-3)]">
                              ·
                            </span>
                            <span className="text-[var(--ink-2)]">
                              {call.partyRole}
                            </span>
                            {call.shipmentReference ? (
                              <>
                                <span aria-hidden="true" className="text-[var(--ink-3)]">
                                  ·
                                </span>
                                <span className="font-mono text-[var(--accent)]">
                                  {call.shipmentReference}
                                </span>
                              </>
                            ) : null}
                            {call.warehouseCode ? (
                              <>
                                <span aria-hidden="true" className="text-[var(--ink-3)]">
                                  ·
                                </span>
                                <span className="font-mono text-[var(--ink-2)]">
                                  WH {call.warehouseCode}
                                </span>
                              </>
                            ) : null}
                          </div>
                          <p className="text-xs text-[var(--ink-2)] truncate mt-1">
                            {call.outcome?.summary || call.objective}
                          </p>
                        </button>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <span
                            className={`text-xs font-medium ${statusToneClass(call.status)}`}
                          >
                            {formatStatusLabel(call.status)}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--ink-3)] tabular-nums">
                            {formatDuration(call.durationSec)} ·{" "}
                            {formatShortTime(call.createdAt)}
                          </span>

                          {call.status === "AWAITING_APPROVAL" && canApprove ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyCallId === call.id}
                                onClick={() =>
                                  void handleApprovalDecision(call.id, "approve")
                                }
                                className="btn btn-primary !py-1 !px-2.5 text-[11px] inline-flex items-center gap-1"
                              >
                                <Check size={12} aria-hidden="true" />
                                <span>Approve &amp; Dial</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyCallId === call.id}
                                onClick={() =>
                                  void handleApprovalDecision(call.id, "reject")
                                }
                                className="btn !py-1 !px-2.5 text-[11px] inline-flex items-center gap-1 text-[var(--crit)]"
                              >
                                <XCircle size={12} aria-hidden="true" />
                                <span>Reject</span>
                              </button>
                            </div>
                          ) : null}

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCallId(isOpen ? null : call.id)
                            }
                            aria-label={isOpen ? "Collapse call details" : "Expand call details"}
                            className="p-1 text-[var(--ink-3)] hover:text-[var(--ink)]"
                          >
                            {isOpen ? (
                              <ChevronUp size={15} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={15} aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isOpen ? (
                        <div className="border-t border-[var(--border)] bg-[var(--ground)] px-4 py-3 grid grid-cols-1 gap-4 lg:grid-cols-12 text-xs">
                          <div className="lg:col-span-5 space-y-2.5">
                            <div>
                              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                                Objective &amp; Policy Gate
                              </span>
                              <p className="text-[var(--ink)] mt-0.5">
                                {call.objective}
                              </p>
                              <p className="text-[11px] text-[var(--ink-3)] mt-1">
                                Policy: {call.policyGate}
                                {call.policyReason ? ` — ${call.policyReason}` : ""}
                              </p>
                            </div>

                            {call.outcome ? (
                              <div className="space-y-1">
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                                  Extracted Logistics Outcome
                                </span>
                                <p className="text-[var(--ink)]">
                                  {call.outcome.summary}
                                </p>
                                <p className="font-mono text-[11px] text-[var(--ink-2)]">
                                  Status: {call.outcome.confirmedStatus}
                                  {call.outcome.confirmedDockBay
                                    ? ` · Dock ${call.outcome.confirmedDockBay}`
                                    : ""}
                                  {call.outcome.revisedEta
                                    ? ` · ETA ${call.outcome.revisedEta}`
                                    : ""}
                                </p>
                              </div>
                            ) : null}

                            {call.appliedUpdates.length > 0 ? (
                              <div>
                                <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                                  Auto-Applied Updates &amp; Agent Handoffs
                                </span>
                                <ul className="mt-1 space-y-0.5 text-[11px] text-[var(--ink-2)] list-disc pl-4">
                                  {call.appliedUpdates.map((u, idx) => (
                                    <li key={idx}>{u}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </div>

                          <div className="lg:col-span-7 space-y-1.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--ink-3)]">
                              Call Transcript ({call.transcript.length} turns)
                            </span>
                            <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-1">
                              {call.transcript.map((t, i) => (
                                <div
                                  key={i}
                                  className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                                >
                                  <span className="font-mono text-[10px] uppercase text-[var(--ink-3)]">
                                    {t.speaker}
                                  </span>
                                  <p className="text-[var(--ink)] mt-0.5">{t.text}</p>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </motion.div>
        ) : null}

        {activeTab === "triggers" ? (
          <motion.div
            key="triggers"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-[var(--border)] px-4 py-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  Autonomous Calling Playbooks &amp; Guardrails
                </h2>
                <p className="text-xs text-[var(--ink-3)]">
                  Control when planning, warehouse, and exception agents
                  auto-dial routine confirmations vs. pause high-stakes calls
                  for operator approval.
                </p>
              </div>
              {canOperate ? (
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleScanOperations()}
                  className="btn btn-primary text-xs inline-flex items-center gap-1.5 shrink-0"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>
                    {scanning ? "Scanning…" : "Run cross-agent scan now"}
                  </span>
                </button>
              ) : null}
            </div>

            <div className="divide-y divide-[var(--border)]">
              {rules.map((rule) => (
                <div
                  key={rule.ruleKey}
                  className="px-4 py-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-medium text-[var(--ink)]">
                        {rule.name}
                      </span>
                      <span aria-hidden="true" className="text-[var(--ink-3)]">
                        ·
                      </span>
                      <span className="font-mono text-[11px] text-[var(--ink-2)]">
                        {rule.partyRole}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-2)]">
                      {rule.description}
                    </p>
                    <p className="text-[11px] text-[var(--ink-3)] font-mono">
                      Trigger: {rule.triggerEvent}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--ground)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        disabled={!canOperate || savingRuleKey === rule.ruleKey}
                        onClick={() =>
                          void handleRuleToggle(rule, {
                            autonomyMode: "AUTO_CALL",
                          })
                        }
                        className={`rounded px-2 py-1 font-medium transition-colors inline-flex items-center gap-1 ${
                          rule.autonomyMode === "AUTO_CALL"
                            ? "bg-[var(--ok)] text-white"
                            : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <ShieldCheck size={12} aria-hidden="true" />
                        <span>Auto-Call</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canOperate || savingRuleKey === rule.ruleKey}
                        onClick={() =>
                          void handleRuleToggle(rule, {
                            autonomyMode: "REQUIRE_APPROVAL",
                          })
                        }
                        className={`rounded px-2 py-1 font-medium transition-colors inline-flex items-center gap-1 ${
                          rule.autonomyMode === "REQUIRE_APPROVAL"
                            ? "bg-[var(--warn)] text-white"
                            : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                        }`}
                      >
                        <ShieldAlert size={12} aria-hidden="true" />
                        <span>Require Approval</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={!canOperate || savingRuleKey === rule.ruleKey}
                      onClick={() =>
                        void handleRuleToggle(rule, { enabled: !rule.enabled })
                      }
                      className={`btn !py-1 !px-2.5 text-xs ${
                        rule.enabled ? "text-[var(--ok)]" : "text-[var(--ink-3)]"
                      }`}
                    >
                      {rule.enabled ? "Enabled" : "Paused"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        ) : null}

        {activeTab === "twilio" ? (
          <motion.div
            key="twilio"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 gap-4 lg:grid-cols-12"
          >
            <section className="lg:col-span-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Twilio Voice Telephony Bridge
                  </h2>
                  <p className="text-xs text-[var(--ink-3)]">
                    Connect a Twilio phone number for real PSTN/SIP inbound and
                    outbound calls with HMAC signature verification.
                  </p>
                </div>
                <span
                  className={`text-xs font-medium ${
                    twilioConfig.configured
                      ? "text-[var(--ok)]"
                      : "text-[var(--ink-3)]"
                  }`}
                >
                  {twilioConfig.configured
                    ? `Connected (${twilioConfig.source})`
                    : "Browser Studio only"}
                </span>
              </div>

              {!isAdmin ? (
                <p className="text-xs text-[var(--ink-2)]">
                  Only workspace administrators can modify Twilio telephony
                  credentials. You can continue using the Live Call Studio for
                  interactive calls.
                </p>
              ) : (
                <form onSubmit={handleSaveTwilio} className="space-y-3">
                  {twilioConfig.configured ? (
                    <div className="rounded-md border border-[var(--border)] bg-[var(--ground)] px-3 py-2 text-xs font-mono text-[var(--ink-2)]">
                      Active SID: {twilioConfig.accountSidMasked} · Caller ID:{" "}
                      {twilioConfig.fromNumber} · Default Voice:{" "}
                      {twilioConfig.defaultVoice}
                    </div>
                  ) : null}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                        Twilio Account SID
                      </span>
                      <input
                        type="text"
                        value={twilioSid}
                        onChange={(e) => setTwilioSid(e.target.value)}
                        placeholder={
                          twilioConfig.accountSidMasked || "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                        }
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                        Twilio Auth Token (stored encrypted server-side)
                      </span>
                      <input
                        type="password"
                        value={twilioAuthToken}
                        onChange={(e) => setTwilioAuthToken(e.target.value)}
                        placeholder={
                          twilioConfig.hasAuthToken
                            ? "•••••••••••••••• (leave blank to keep)"
                            : "Enter Twilio Auth Token"
                        }
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="space-y-1 block">
                      <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                        Twilio Phone Number (E.164)
                      </span>
                      <input
                        type="tel"
                        value={twilioFrom}
                        onChange={(e) => setTwilioFrom(e.target.value)}
                        placeholder="+14155550199"
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
                      />
                    </label>
                    <label className="space-y-1 block">
                      <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                        Default Voice
                      </span>
                      <select
                        value={twilioDefaultVoice}
                        onChange={(e) =>
                          setTwilioDefaultVoice(normalizeLiveVoice(e.target.value))
                        }
                        className="w-full rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                      >
                        {LIVE_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label} — {v.tone}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {twilioFeedback ? (
                    <p
                      className={`text-xs ${
                        twilioFeedback.tone === "ok"
                          ? "text-[var(--ok)]"
                          : "text-[var(--crit)]"
                      }`}
                    >
                      {twilioFeedback.text}
                    </p>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={twilioBusy}
                      className="btn btn-primary text-xs"
                    >
                      {twilioBusy ? "Saving…" : "Save Twilio Bridge"}
                    </button>
                    {twilioConfig.source === "workspace" ? (
                      <button
                        type="button"
                        disabled={twilioBusy}
                        onClick={() => void handleDisconnectTwilio()}
                        className="btn text-xs text-[var(--crit)]"
                      >
                        Disconnect
                      </button>
                    ) : null}
                  </div>
                </form>
              )}
            </section>

            {/* Right column: Signed Webhooks & E.164 Test Dial */}
            <section className="lg:col-span-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 space-y-4">
              <div className="border-b border-[var(--border)] pb-3">
                <h2 className="text-sm font-semibold text-[var(--ink)]">
                  Signed Twilio Webhooks &amp; Test Dial
                </h2>
                <p className="text-xs text-[var(--ink-3)]">
                  Paste these endpoints into your Twilio Phone Number Voice
                  configuration. Every callback verifies X-Twilio-Signature.
                </p>
              </div>

              {webhooks ? (
                <div className="space-y-3">
                  <div>
                    <span className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      A Call Comes In (POST TwiML)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 truncate rounded border border-[var(--border)] bg-[var(--ground)] px-2 py-1.5 text-[11px] font-mono text-[var(--ink)]">
                        {webhooks.voiceUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText("voice", webhooks.voiceUrl)}
                        className="btn !px-2 !py-1.5 text-xs shrink-0"
                        aria-label="Copy inbound voice webhook URL"
                      >
                        {copiedField === "voice" ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
                      Call Status Changes (POST Callback)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 truncate rounded border border-[var(--border)] bg-[var(--ground)] px-2 py-1.5 text-[11px] font-mono text-[var(--ink)]">
                        {webhooks.statusUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText("status", webhooks.statusUrl)}
                        className="btn !px-2 !py-1.5 text-xs shrink-0"
                        aria-label="Copy status webhook URL"
                      >
                        {copiedField === "status" ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[var(--ink-3)]">
                  Admin role required to display workspace webhook tokens.
                </p>
              )}

              {isAdmin ? (
                <form
                  onSubmit={handleTwilioTestDial}
                  className="border-t border-[var(--border)] pt-3 space-y-2"
                >
                  <span className="block text-[11px] font-medium text-[var(--ink-2)]">
                    Place Outbound Test Call (E.164)
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="tel"
                      value={testDialNumber}
                      onChange={(e) => setTestDialNumber(e.target.value)}
                      placeholder="+14155552671"
                      className="flex-1 rounded-md border border-[var(--border)] bg-[var(--ground)] px-2.5 py-1.5 text-xs font-mono text-[var(--ink)]"
                    />
                    <button
                      type="submit"
                      disabled={twilioBusy || !testDialNumber.trim()}
                      className="btn btn-primary text-xs shrink-0"
                    >
                      Test Dial
                    </button>
                  </div>
                </form>
              ) : null}
            </section>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
