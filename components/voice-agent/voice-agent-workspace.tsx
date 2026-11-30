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

function statusTone(status: VoiceCallDTO["status"]): "ok" | "warn" | "crit" | "info" | "neutral" {
  switch (status) {
    case "COMPLETED":
      return "ok";
    case "AWAITING_APPROVAL":
    case "QUEUED":
    case "DIALING":
      return "warn";
    case "IN_PROGRESS":
      return "info";
    case "FAILED":
    case "REJECTED":
      return "crit";
    default:
      return "neutral";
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
    <div className="ws-panel-stack">
      {/* Header strip */}
      <div className="va-header">
        <div className="page-head">
          <h1>Supply Chain Voice Agent</h1>
          <p>
            Autonomous inbound and outbound calling across customers, suppliers,
            warehouses, carriers, and drivers — synced live with planning,
            warehouse, and exception agents.
          </p>
        </div>
        <div className="va-header-actions">
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="ws-btn"
          >
            <RefreshCw size={14} strokeWidth={1.85} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          {canOperate ? (
            <button
              type="button"
              onClick={() => void handleScanOperations()}
              disabled={scanning}
              className="ws-btn ws-btn-primary"
            >
              <Sparkles size={14} strokeWidth={1.85} aria-hidden="true" />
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
        <div className="va-scan-banner">
          <span className="va-scan-banner-text">
            <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
            <span>{scanSummary}</span>
          </span>
          <button
            type="button"
            onClick={() => setActiveTab("queue")}
            className="ws-btn ws-btn-sm"
          >
            <span>Inspect queue</span>
          </button>
        </div>
      ) : null}

      {/* Compact 4-tile KPI strip */}
      <dl className="tiles">
        <div className="tile">
          <dt>Active / Queued Calls</dt>
          <dd>{metrics.activeOrQueued}</dd>
          <small>live studio &amp; Twilio bridge</small>
        </div>
        <div className="tile ok">
          <dt>Completed Calls</dt>
          <dd>{metrics.completedTotal}</dd>
          <small>transcripts &amp; outcomes stored</small>
        </div>
        <div className={metrics.awaitingApproval > 0 ? "tile warn" : "tile"}>
          <dt>Awaiting Approval</dt>
          <dd>{metrics.awaitingApproval}</dd>
          <small>high-stakes outbound gate</small>
        </div>
        <div className="tile">
          <dt>Auto-Applied Updates</dt>
          <dd>{metrics.autoUpdatesApplied}</dd>
          <small>milestones &amp; agent handoffs</small>
        </div>
      </dl>

      {/* Segmented workspace tab bar */}
      <div
        role="tablist"
        aria-label="Voice Agent workspaces"
        className="va-tab-bar"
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
              data-active={active}
              onClick={() => setActiveTab(tab.id)}
              className="va-tab-btn"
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
            className="va-studio-grid"
          >
            {/* Left column: Call Configuration */}
            <section className="ws-card">
              <div className="ws-card-head va-card-head-divider">
                <div className="ws-card-title-group">
                  <div className="ws-card-title">
                    <PhoneCall size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Call Setup &amp; Context</span>
                  </div>
                  <p className="ws-card-sub">
                    Auto-calls routine checks · approval-gates high-stakes objectives
                  </p>
                </div>
                <span className="ws-endpoint-badge">
                  {twilioConfig.configured ? "Twilio + Studio" : "Studio ready"}
                </span>
              </div>

              {/* Direction toggle */}
              <div className="ws-field">
                <div className="ws-field-head">
                  <span className="ws-field-label">Call Direction</span>
                </div>
                <div className="va-dir-grid">
                  <button
                    type="button"
                    disabled={liveStatus !== "idle"}
                    data-active={direction === "OUTBOUND"}
                    onClick={() => setDirection("OUTBOUND")}
                    className="va-seg-btn"
                  >
                    <PhoneOutgoing size={14} strokeWidth={1.85} aria-hidden="true" />
                    <span>Outbound Call</span>
                  </button>
                  <button
                    type="button"
                    disabled={liveStatus !== "idle"}
                    data-active={direction === "INBOUND"}
                    onClick={() => setDirection("INBOUND")}
                    className="va-seg-btn"
                  >
                    <PhoneIncoming size={14} strokeWidth={1.85} aria-hidden="true" />
                    <span>Inbound Call</span>
                  </button>
                </div>
              </div>

              {/* Party Role selector */}
              <div className="ws-field">
                <div className="ws-field-head">
                  <span className="ws-field-label">Counterparty Role</span>
                  <span className="ws-field-hint">
                    {PARTY_OPTIONS.find((p) => p.id === partyRole)?.hint}
                  </span>
                </div>
                <div className="va-party-grid">
                  {PARTY_OPTIONS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={liveStatus !== "idle"}
                      data-active={partyRole === p.id}
                      onClick={() => handleRoleChange(p.id)}
                      className="va-seg-btn"
                    >
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Linked Shipment & Warehouse */}
              <div className="ws-form-grid-2">
                <div className="ws-field">
                  <div className="ws-field-head">
                    <label htmlFor="va-linked-shipment" className="ws-field-label">
                      Linked Shipment
                    </label>
                  </div>
                  <select
                    id="va-linked-shipment"
                    value={shipmentRef}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => handleShipmentChange(e.target.value)}
                    className="ws-select mono"
                  >
                    <option value="">None</option>
                    {shipments.map((s) => (
                      <option key={s.id} value={s.reference}>
                        {s.reference} · {s.state}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ws-field">
                  <div className="ws-field-head">
                    <label htmlFor="va-linked-warehouse" className="ws-field-label">
                      Linked Warehouse
                    </label>
                  </div>
                  <select
                    id="va-linked-warehouse"
                    value={warehouseCode}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => handleWarehouseChange(e.target.value)}
                    className="ws-select mono"
                  >
                    <option value="">None</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.code}>
                        {w.code} · {w.city || w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Counterparty Name & Phone */}
              <div className="ws-form-grid-2">
                <div className="ws-field">
                  <div className="ws-field-head">
                    <label htmlFor="va-party-name" className="ws-field-label">
                      Counterparty Name
                    </label>
                  </div>
                  <input
                    id="va-party-name"
                    type="text"
                    value={counterpartyName}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => setCounterpartyName(e.target.value)}
                    placeholder="e.g. Lagos North Hub Desk"
                    className="ws-input"
                  />
                </div>

                <div className="ws-field">
                  <div className="ws-field-head">
                    <label htmlFor="va-party-phone" className="ws-field-label">
                      Phone Number
                    </label>
                    <span className="ws-field-hint">Optional E.164</span>
                  </div>
                  <input
                    id="va-party-phone"
                    type="tel"
                    value={phoneNumber}
                    disabled={liveStatus !== "idle"}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+14155552671"
                    className="ws-input mono"
                  />
                </div>
              </div>

              {/* Voice & Objective */}
              <div className="ws-field">
                <div className="ws-field-head">
                  <label htmlFor="va-voice-persona" className="ws-field-label">
                    Voice Persona
                  </label>
                </div>
                <select
                  id="va-voice-persona"
                  value={voiceName}
                  disabled={liveStatus !== "idle"}
                  onChange={(e) =>
                    setVoiceName(normalizeLiveVoice(e.target.value))
                  }
                  className="ws-select"
                >
                  {LIVE_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label} — {v.tone}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ws-field">
                <div className="ws-field-head">
                  <label htmlFor="va-call-objective" className="ws-field-label">
                    Call Objective
                  </label>
                </div>
                <textarea
                  id="va-call-objective"
                  rows={3}
                  value={objective}
                  disabled={liveStatus !== "idle"}
                  onChange={(e) => setObjective(e.target.value)}
                  placeholder="Describe what the Voice Agent should confirm or resolve..."
                  className="va-textarea"
                />
              </div>

              {/* Action Buttons */}
              <div className="va-studio-actions">
                {liveStatus === "idle" ? (
                  <>
                    <button
                      type="button"
                      disabled={!canOperate}
                      onClick={() => void startLiveStudioCall()}
                      className="ws-btn ws-btn-primary va-action-main"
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
                      className="ws-btn"
                    >
                      <PhoneForwarded size={14} strokeWidth={1.85} aria-hidden="true" />
                      <span>Dial Phone (Twilio)</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={liveStatus === "finalizing"}
                    onClick={() => void endAndApplyOutcomes()}
                    className="ws-btn ws-btn-danger va-action-main"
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
            <section className="ws-card ws-card-flush va-monitor-card">
              <div className="ws-table-head">
                <div className="va-monitor-title-wrap">
                  <span
                    className="va-monitor-icon"
                    data-live={liveStatus === "live"}
                  >
                    <Volume2 size={16} strokeWidth={1.85} aria-hidden="true" />
                  </span>
                  <div>
                    <div className="ws-card-title">
                      <span>
                        {liveStatus === "live"
                          ? `Live Call · ${counterpartyName}`
                          : liveStatus === "connecting"
                            ? "Connecting Live Audio…"
                            : liveStatus === "finalizing"
                              ? "Finalizing & Syncing Agents…"
                              : "Live Call Monitor & Transcript"}
                      </span>
                    </div>
                    <div className="va-monitor-sub">
                      {direction} · {partyRole}
                      {shipmentRef ? ` · ${shipmentRef}` : ""}
                      {warehouseCode ? ` · ${warehouseCode}` : ""}
                      {liveStatus === "live" ? ` · ${formatDuration(elapsedSec)}` : ""}
                    </div>
                  </div>
                </div>

                {liveStatus === "live" ? (
                  <div className="va-live-controls">
                    <div
                      className="va-audio-meter"
                      aria-label="Live audio level"
                    >
                      {[0.25, 0.55, 0.9, 0.7, 0.4, 0.8, 0.5].map((scale, idx) => (
                        <span
                          key={idx}
                          className="va-audio-bar"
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
                        className="ws-btn ws-btn-sm"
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
                  className="va-studio-notice"
                  data-tone={studioNotice.tone}
                >
                  <strong>{studioNotice.text}</strong>
                  {studioNotice.details && studioNotice.details.length > 0 ? (
                    <ul>
                      {studioNotice.details.map((d, idx) => (
                        <li key={idx}>{d}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {/* Transcript body */}
              <div className="va-transcript-body">
                {liveTranscript.length === 0 ? (
                  <div className="va-transcript-empty">
                    <div className="va-empty-badge">
                      <PhoneCall size={22} strokeWidth={1.75} aria-hidden="true" />
                    </div>
                    <strong>
                      Ready to handle inbound or outbound supply chain calls
                    </strong>
                    <p>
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
                      className="va-turn-card"
                      data-speaker={turn.speaker}
                    >
                      <div className="va-turn-head">
                        <span className="va-turn-speaker">
                          {turn.speaker === "agent"
                            ? "Voice Agent"
                            : turn.speaker === "counterparty"
                              ? `${counterpartyName} (${partyRole})`
                              : "System"}
                        </span>
                        <span className="va-turn-time">
                          {formatShortTime(turn.at)}
                        </span>
                      </div>
                      <p className="va-turn-text">{turn.text}</p>
                    </div>
                  ))
                )}
              </div>

              {/* Text-turn fallback bar during live session */}
              <form onSubmit={sendStudioTextTurn} className="va-chat-form">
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
                  className="ws-input"
                />
                <button
                  type="submit"
                  disabled={liveStatus !== "live" || !textTurnInput.trim()}
                  className="ws-btn ws-btn-primary"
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
            className="ws-card ws-card-flush"
          >
            {/* Filters bar */}
            <div className="va-filter-bar">
              <input
                type="search"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Search counterparty, shipment ref, warehouse, or objective…"
                className="ws-input va-filter-search"
              />
              <select
                value={queueDirection}
                onChange={(e) =>
                  setQueueDirection(e.target.value as "ALL" | VoiceCallDirection)
                }
                aria-label="Filter by direction"
                className="ws-select va-filter-select"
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
                className="ws-select va-filter-select"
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
                className="ws-select va-filter-select"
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
              <div className="va-empty-panel">
                <strong>No voice calls match your filter</strong>
                <p>
                  Start a call in Live Call Studio or click Scan &amp; dispatch
                  needed calls to trigger autonomous warehouse and supplier calls.
                </p>
              </div>
            ) : (
              <div className="va-call-list">
                {filteredCalls.map((call) => {
                  const isOpen = expandedCallId === call.id;
                  return (
                    <div key={call.id} className="va-call-item">
                      <div className="va-call-row">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCallId(isOpen ? null : call.id)
                          }
                          className="va-call-summary-btn"
                        >
                          <div className="va-call-meta-row">
                            <span className="ws-endpoint-badge">
                              {call.direction}
                            </span>
                            <strong className="va-call-party">
                              {call.counterpartyName}
                            </strong>
                            <span className="ws-scope-chip">
                              {call.partyRole}
                            </span>
                            {call.shipmentReference ? (
                              <span className="ref">
                                {call.shipmentReference}
                              </span>
                            ) : null}
                            {call.warehouseCode ? (
                              <span className="ws-scope-chip mono">
                                WH {call.warehouseCode}
                              </span>
                            ) : null}
                          </div>
                          <p className="va-call-objective">
                            {call.outcome?.summary || call.objective}
                          </p>
                        </button>

                        <div className="va-call-right">
                          <span
                            className="pill"
                            data-tone={statusTone(call.status)}
                          >
                            {formatStatusLabel(call.status)}
                          </span>
                          <span className="va-call-time">
                            {formatDuration(call.durationSec)} ·{" "}
                            {formatShortTime(call.createdAt)}
                          </span>

                          {call.status === "AWAITING_APPROVAL" && canApprove ? (
                            <div className="ws-inline-actions">
                              <button
                                type="button"
                                disabled={busyCallId === call.id}
                                onClick={() =>
                                  void handleApprovalDecision(call.id, "approve")
                                }
                                className="ws-btn ws-btn-primary ws-btn-sm"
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
                                className="ws-btn ws-btn-danger ws-btn-sm"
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
                            aria-label={
                              isOpen
                                ? "Collapse call details"
                                : "Expand call details"
                            }
                            className="ws-btn ws-btn-sm"
                          >
                            {isOpen ? (
                              <ChevronUp size={14} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={14} aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </div>

                      {isOpen ? (
                        <div className="va-call-detail">
                          <div className="va-detail-col">
                            <div className="va-detail-block">
                              <span className="va-detail-label">
                                Objective &amp; Policy Gate
                              </span>
                              <p className="va-detail-text">{call.objective}</p>
                              <p className="va-detail-sub">
                                Policy: {call.policyGate}
                                {call.policyReason
                                  ? ` — ${call.policyReason}`
                                  : ""}
                              </p>
                            </div>

                            {call.outcome ? (
                              <div className="va-detail-block">
                                <span className="va-detail-label">
                                  Extracted Logistics Outcome
                                </span>
                                <p className="va-detail-text">
                                  {call.outcome.summary}
                                </p>
                                <p className="va-detail-mono">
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
                              <div className="va-detail-block">
                                <span className="va-detail-label">
                                  Auto-Applied Updates &amp; Agent Handoffs
                                </span>
                                <ul className="va-detail-list">
                                  {call.appliedUpdates.map((u, idx) => (
                                    <li key={idx}>{u}</li>
                                  ))}
                                </ul>
                              </div>
                            ) : null}
                          </div>

                          <div className="va-detail-col">
                            <span className="va-detail-label">
                              Call Transcript ({call.transcript.length} turns)
                            </span>
                            <div className="va-detail-transcript">
                              {call.transcript.map((t, i) => (
                                <div key={i} className="va-detail-turn">
                                  <span className="va-turn-speaker">
                                    {t.speaker}
                                  </span>
                                  <p className="va-turn-text">{t.text}</p>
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
            className="ws-card ws-card-flush"
          >
            <div className="ws-table-head">
              <div className="ws-card-title-group">
                <div className="ws-card-title">
                  <Sliders size={16} strokeWidth={1.85} aria-hidden="true" />
                  <span>Autonomous Calling Playbooks &amp; Guardrails</span>
                </div>
                <p className="ws-card-sub">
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
                  className="ws-btn ws-btn-primary"
                >
                  <Sparkles size={13} aria-hidden="true" />
                  <span>
                    {scanning ? "Scanning…" : "Run cross-agent scan now"}
                  </span>
                </button>
              ) : null}
            </div>

            <div className="va-rule-list">
              {rules.map((rule) => (
                <div key={rule.ruleKey} className="va-rule-item">
                  <div className="va-rule-info">
                    <div className="va-rule-head">
                      <strong>{rule.name}</strong>
                      <span className="ws-scope-chip">{rule.partyRole}</span>
                    </div>
                    <p className="va-rule-desc">{rule.description}</p>
                    <span className="va-rule-trigger">
                      Trigger: {rule.triggerEvent}
                    </span>
                  </div>

                  <div className="va-rule-controls">
                    <div className="va-mode-group">
                      <button
                        type="button"
                        disabled={!canOperate || savingRuleKey === rule.ruleKey}
                        data-active={rule.autonomyMode === "AUTO_CALL"}
                        data-mode="auto"
                        onClick={() =>
                          void handleRuleToggle(rule, {
                            autonomyMode: "AUTO_CALL",
                          })
                        }
                        className="va-mode-btn"
                      >
                        <ShieldCheck size={13} aria-hidden="true" />
                        <span>Auto-Call</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canOperate || savingRuleKey === rule.ruleKey}
                        data-active={rule.autonomyMode === "REQUIRE_APPROVAL"}
                        data-mode="gate"
                        onClick={() =>
                          void handleRuleToggle(rule, {
                            autonomyMode: "REQUIRE_APPROVAL",
                          })
                        }
                        className="va-mode-btn"
                      >
                        <ShieldAlert size={13} aria-hidden="true" />
                        <span>Require Approval</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      disabled={!canOperate || savingRuleKey === rule.ruleKey}
                      onClick={() =>
                        void handleRuleToggle(rule, { enabled: !rule.enabled })
                      }
                      className="biz-switch"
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
            className="va-studio-grid"
          >
            <section className="ws-card">
              <div className="ws-card-head va-card-head-divider">
                <div className="ws-card-title-group">
                  <div className="ws-card-title">
                    <Phone size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Twilio Voice Telephony Bridge</span>
                  </div>
                  <p className="ws-card-sub">
                    Connect a Twilio phone number for real PSTN/SIP inbound and
                    outbound calls with HMAC signature verification.
                  </p>
                </div>
                <span
                  className="pill"
                  data-tone={twilioConfig.configured ? "ok" : "neutral"}
                >
                  {twilioConfig.configured
                    ? `Connected (${twilioConfig.source})`
                    : "Browser Studio only"}
                </span>
              </div>

              {!isAdmin ? (
                <p className="ws-card-sub">
                  Only workspace administrators can modify Twilio telephony
                  credentials. You can continue using the Live Call Studio for
                  interactive calls.
                </p>
              ) : (
                <form onSubmit={handleSaveTwilio} className="ws-panel-stack">
                  {twilioConfig.configured ? (
                    <div className="ws-endpoint-item">
                      <code className="ws-endpoint-code">
                        Active SID: {twilioConfig.accountSidMasked} · Caller ID:{" "}
                        {twilioConfig.fromNumber} · Default Voice:{" "}
                        {twilioConfig.defaultVoice}
                      </code>
                    </div>
                  ) : null}

                  <div className="ws-form-grid-2">
                    <div className="ws-field">
                      <div className="ws-field-head">
                        <label htmlFor="va-twilio-sid" className="ws-field-label">
                          Twilio Account SID
                        </label>
                      </div>
                      <input
                        id="va-twilio-sid"
                        type="text"
                        value={twilioSid}
                        onChange={(e) => setTwilioSid(e.target.value)}
                        placeholder={
                          twilioConfig.accountSidMasked ||
                          "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                        }
                        className="ws-input mono"
                      />
                    </div>
                    <div className="ws-field">
                      <div className="ws-field-head">
                        <label htmlFor="va-twilio-token" className="ws-field-label">
                          Twilio Auth Token
                        </label>
                        <span className="ws-field-hint">Encrypted at rest</span>
                      </div>
                      <input
                        id="va-twilio-token"
                        type="password"
                        value={twilioAuthToken}
                        onChange={(e) => setTwilioAuthToken(e.target.value)}
                        placeholder={
                          twilioConfig.hasAuthToken
                            ? "•••••••••••••••• (leave blank to keep)"
                            : "Enter Twilio Auth Token"
                        }
                        className="ws-input mono"
                      />
                    </div>
                  </div>

                  <div className="ws-form-grid-2">
                    <div className="ws-field">
                      <div className="ws-field-head">
                        <label htmlFor="va-twilio-from" className="ws-field-label">
                          Twilio Phone Number (E.164)
                        </label>
                      </div>
                      <input
                        id="va-twilio-from"
                        type="tel"
                        value={twilioFrom}
                        onChange={(e) => setTwilioFrom(e.target.value)}
                        placeholder="+14155550199"
                        className="ws-input mono"
                      />
                    </div>
                    <div className="ws-field">
                      <div className="ws-field-head">
                        <label htmlFor="va-twilio-voice" className="ws-field-label">
                          Default Voice
                        </label>
                      </div>
                      <select
                        id="va-twilio-voice"
                        value={twilioDefaultVoice}
                        onChange={(e) =>
                          setTwilioDefaultVoice(
                            normalizeLiveVoice(e.target.value),
                          )
                        }
                        className="ws-select"
                      >
                        {LIVE_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label} — {v.tone}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {twilioFeedback ? (
                    <div
                      className="biz-notice"
                      data-tone={twilioFeedback.tone === "ok" ? "ok" : "err"}
                    >
                      {twilioFeedback.text}
                    </div>
                  ) : null}

                  <div className="ws-card-foot">
                    <span className="ws-foot-note">
                      Credentials are AES-256-GCM encrypted in workspace storage.
                    </span>
                    <div className="ws-inline-actions">
                      {twilioConfig.source === "workspace" ? (
                        <button
                          type="button"
                          disabled={twilioBusy}
                          onClick={() => void handleDisconnectTwilio()}
                          className="ws-btn ws-btn-danger"
                        >
                          <span>Disconnect</span>
                        </button>
                      ) : null}
                      <button
                        type="submit"
                        disabled={twilioBusy}
                        className="ws-btn ws-btn-primary"
                      >
                        <span>
                          {twilioBusy ? "Saving…" : "Save Twilio Bridge"}
                        </span>
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </section>

            {/* Right column: Signed Webhooks & E.164 Test Dial */}
            <section className="ws-card">
              <div className="ws-card-head va-card-head-divider">
                <div className="ws-card-title-group">
                  <div className="ws-card-title">
                    <ShieldCheck size={16} strokeWidth={1.85} aria-hidden="true" />
                    <span>Signed Twilio Webhooks &amp; Test Dial</span>
                  </div>
                  <p className="ws-card-sub">
                    Paste these endpoints into your Twilio Phone Number Voice
                    configuration. Every callback verifies X-Twilio-Signature.
                  </p>
                </div>
              </div>

              {webhooks ? (
                <div className="ws-endpoint-list">
                  <div className="ws-endpoint-item">
                    <div className="ws-endpoint-meta">
                      <span className="ws-endpoint-label">
                        A Call Comes In
                      </span>
                      <span className="ws-endpoint-badge">POST TwiML</span>
                    </div>
                    <div className="ws-endpoint-box">
                      <code className="ws-endpoint-code">
                        {webhooks.voiceUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText("voice", webhooks.voiceUrl)}
                        className="ws-btn ws-btn-sm"
                        aria-label="Copy inbound voice webhook URL"
                      >
                        {copiedField === "voice" ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                        <span>{copiedField === "voice" ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>

                  <div className="ws-endpoint-item">
                    <div className="ws-endpoint-meta">
                      <span className="ws-endpoint-label">
                        Call Status Changes
                      </span>
                      <span className="ws-endpoint-badge">POST Callback</span>
                    </div>
                    <div className="ws-endpoint-box">
                      <code className="ws-endpoint-code">
                        {webhooks.statusUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText("status", webhooks.statusUrl)
                        }
                        className="ws-btn ws-btn-sm"
                        aria-label="Copy status webhook URL"
                      >
                        {copiedField === "status" ? (
                          <Check size={13} aria-hidden="true" />
                        ) : (
                          <Copy size={13} aria-hidden="true" />
                        )}
                        <span>
                          {copiedField === "status" ? "Copied" : "Copy"}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="ws-card-sub">
                  Admin role required to display workspace webhook tokens.
                </p>
              )}

              {isAdmin ? (
                <form
                  onSubmit={handleTwilioTestDial}
                  className="va-test-dial-form"
                >
                  <div className="ws-field">
                    <div className="ws-field-head">
                      <label htmlFor="va-test-dial" className="ws-field-label">
                        Place Outbound Test Call (E.164)
                      </label>
                    </div>
                    <div className="va-test-dial-row">
                      <input
                        id="va-test-dial"
                        type="tel"
                        value={testDialNumber}
                        onChange={(e) => setTestDialNumber(e.target.value)}
                        placeholder="+14155552671"
                        className="ws-input mono"
                      />
                      <button
                        type="submit"
                        disabled={twilioBusy || !testDialNumber.trim()}
                        className="ws-btn ws-btn-primary"
                      >
                        <PhoneForwarded size={13} aria-hidden="true" />
                        <span>Test Dial</span>
                      </button>
                    </div>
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
