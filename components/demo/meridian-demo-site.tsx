"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Globe,
  MessageCircle,
  Package,
  Plug,
  Search,
  Send,
  Ship,
  Snowflake,
  Sparkles,
  Terminal,
  Truck,
} from "lucide-react";

interface WebhookLogEntry {
  id: string;
  at: string;
  endpoint: string;
  status: number;
  latencyMs: number;
  summary: string;
  payloadPreview: string;
}

interface TrackingResult {
  orgName: string;
  reference: string;
  state: string;
  originCity: string;
  destinationCity: string;
  cargoSummary: string | null;
  weightKg: number | null;
  packageCount: number | null;
  deadline: string | null;
  updatedAt: string;
  timeline: Array<{ label: string; timestamp: string; detail: string | null }>;
}

interface ChatTurn {
  role: "visitor" | "agent";
  text: string;
  at: string;
}

const STORAGE_KEY = "meridian_demo_logisops_cfg_v1";

export function MeridianDemoSite() {
  // Workspace connection settings (saved locally in browser)
  const [apiKey, setApiKey] = useState("");
  const [widgetSiteKey, setWidgetSiteKey] = useState("");
  const [telegramUsername, setTelegramUsername] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [configOpen, setConfigOpen] = useState(true);
  const [connectionStatus, setConnectionStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Booking form state
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [originCity, setOriginCity] = useState("Lagos");
  const [destinationCity, setDestinationCity] = useState("Abuja");
  const [cargoDesc, setCargoDesc] = useState("Medical Diagnostics & Electronics");
  const [weightKg, setWeightKg] = useState("45");
  const [quantity, setQuantity] = useState("6");
  const [mode, setMode] = useState<"ROAD" | "AIR" | "SEA">("ROAD");
  const [incoterm, setIncoterm] = useState("DAP");
  const [hsCode, setHsCode] = useState("8471.30");
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookedRef, setBookedRef] = useState<string | null>(null);
  const [bookingMsg, setBookingMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Public tracking state
  const [trackRef, setTrackRef] = useState("");
  const [trackBusy, setTrackBusy] = useState(false);
  const [tracking, setTracking] = useState<TrackingResult | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);

  // Partner / IoT / MCP webhook triggers
  const [excRef, setExcRef] = useState("");
  const [excSummary, setExcSummary] = useState("Customs inspection hold at destination port terminal");
  const [iotTemp, setIotTemp] = useState("-4.2");
  const [mcpCountry, setMcpCountry] = useState("Nigeria");
  const [mcpResult, setMcpResult] = useState<string | null>(null);
  const [triggerBusy, setTriggerBusy] = useState(false);

  // Live AI Website Chat state
  const [visitorId] = useState(() => `demo-${Math.random().toString(36).slice(2, 10)}`);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([
    {
      role: "agent",
      text: "Welcome to Meridian Global Freight! Ask me to track a shipment, explain customs/Incoterms, or book a new freight order — I connect directly to your LogisOps AI Support Agent.",
      at: new Date().toLocaleTimeString(),
    },
  ]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Live Webhook Inspector
  const [logs, setLogs] = useState<WebhookLogEntry[]>([]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, string>;
        if (parsed.apiKey) setApiKey(parsed.apiKey);
        if (parsed.widgetSiteKey) setWidgetSiteKey(parsed.widgetSiteKey);
        if (parsed.telegramUsername) setTelegramUsername(parsed.telegramUsername);
        if (parsed.whatsappNumber) setWhatsappNumber(parsed.whatsappNumber);
        if (parsed.apiKey) setConfigOpen(false);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chatTurns]);

  function saveConfig() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ apiKey, widgetSiteKey, telegramUsername, whatsappNumber }),
      );
    } catch {
      // ignore
    }
  }

  function pushLog(entry: Omit<WebhookLogEntry, "id" | "at">) {
    setLogs((prev) => [
      {
        ...entry,
        id: Math.random().toString(36).slice(2, 9),
        at: new Date().toLocaleTimeString(),
      },
      ...prev.slice(0, 14),
    ]);
  }

  async function testConnection() {
    saveConfig();
    if (!apiKey.trim()) {
      setConnectionStatus({
        ok: false,
        text: "Paste a Connector API Key from LogisOps → Settings → Integrations & EDI first.",
      });
      return;
    }
    const t0 = performance.now();
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      const data = await res.json();
      const latencyMs = Math.round(performance.now() - t0);
      pushLog({
        endpoint: "POST /api/mcp (tools/list)",
        status: res.status,
        latencyMs,
        summary: res.ok
          ? `Connected — ${data.result?.tools?.length ?? 0} MCP tools ready`
          : (data.error?.message ?? "Unauthorized"),
        payloadPreview: JSON.stringify(data).slice(0, 260),
      });
      if (res.ok) {
        setConnectionStatus({
          ok: true,
          text: `Connected live to LogisOps (${data.result?.tools?.length ?? 15} MCP tools verified in ${latencyMs}ms)`,
        });
        setConfigOpen(false);
      } else {
        setConnectionStatus({
          ok: false,
          text: data.error?.message ?? "API key rejected. Create one in Settings → Integrations & EDI.",
        });
      }
    } catch (err) {
      setConnectionStatus({
        ok: false,
        text: err instanceof Error ? err.message : "Network error",
      });
    }
  }

  async function submitBooking(e: React.FormEvent) {
    e.preventDefault();
    saveConfig();
    if (!apiKey.trim()) {
      setBookingMsg({
        ok: false,
        text: "Connect your LogisOps Connector API Key in the top bar first so this webhook can deliver to your workspace.",
      });
      setConfigOpen(true);
      return;
    }
    setBookingBusy(true);
    setBookingMsg(null);
    const t0 = performance.now();
    const payload = {
      entityType: "ORDER",
      customerName: customerName.trim() || "Meridian Direct Client",
      customerEmail: customerEmail.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      originCity: originCity.trim(),
      destinationCity: destinationCity.trim(),
      cargoDescription: cargoDesc.trim(),
      weightKg: Number(weightKg) || 25,
      quantity: Number(quantity) || 1,
      preferredMode: mode,
      incoterm,
      hsCode: hsCode.trim() || undefined,
      source: "meridian-demo-website",
    };

    try {
      const res = await fetch("/api/v1/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
          "Idempotency-Key": `demo-ord-${Date.now()}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      const latencyMs = Math.round(performance.now() - t0);
      const ref =
        data.shipmentReference ||
        data.results?.[0]?.shipmentReference ||
        data.createdShipments?.[0] ||
        null;

      pushLog({
        endpoint: "POST /api/v1/ingest (ORDER)",
        status: res.status,
        latencyMs,
        summary: res.ok
          ? `Order ingested → ${ref ?? "Dispatched to AI Orchestrator"}`
          : (data.error ?? "Ingestion failed"),
        payloadPreview: JSON.stringify(data).slice(0, 280),
      });

      if (!res.ok) {
        setBookingMsg({ ok: false, text: data.error ?? "Booking webhook failed." });
      } else {
        setBookedRef(ref);
        if (ref) {
          setTrackRef(ref);
          setExcRef(ref);
        }
        setBookingMsg({
          ok: true,
          text: ref
            ? `Booked! LogisOps created shipment ${ref} and triggered Gemini Neon route planning.`
            : "Order webhook accepted by LogisOps! Check Orders & Shipments in your dashboard.",
        });
      }
    } catch (err) {
      setBookingMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Network error",
      });
    } finally {
      setBookingBusy(false);
    }
  }

  async function lookupTracking(refToSearch?: string) {
    const clean = (refToSearch ?? trackRef).trim();
    if (!clean) return;
    setTrackBusy(true);
    setTrackError(null);
    const t0 = performance.now();
    try {
      const res = await fetch(`/api/public/track/${encodeURIComponent(clean)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      const latencyMs = Math.round(performance.now() - t0);
      pushLog({
        endpoint: `GET /api/public/track/${clean}`,
        status: res.status,
        latencyMs,
        summary: res.ok
          ? `${data.tracking?.reference} · ${data.tracking?.state}`
          : (data.error ?? "Not found"),
        payloadPreview: JSON.stringify(data).slice(0, 260),
      });
      if (!res.ok || !data.tracking) {
        setTracking(null);
        setTrackError(data.error ?? `No public tracking record found for ${clean}.`);
      } else {
        setTracking(data.tracking);
      }
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : "Failed to look up shipment.");
    } finally {
      setTrackBusy(false);
    }
  }

  async function fireExceptionWebhook() {
    if (!apiKey.trim()) {
      setConfigOpen(true);
      return;
    }
    setTriggerBusy(true);
    const t0 = performance.now();
    try {
      const res = await fetch("/api/v1/ingest", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          entityType: "EXCEPTION",
          shipmentRef: excRef.trim() || bookedRef || "LG-DEMO-01",
          summary: excSummary.trim(),
          severity: "HIGH",
        }),
      });
      const data = await res.json();
      pushLog({
        endpoint: "POST /api/v1/ingest (EXCEPTION)",
        status: res.status,
        latencyMs: Math.round(performance.now() - t0),
        summary: res.ok ? "Exception alert delivered to LogisOps" : (data.error ?? "Failed"),
        payloadPreview: JSON.stringify(data).slice(0, 260),
      });
    } finally {
      setTriggerBusy(false);
    }
  }

  async function fireIotTempWebhook() {
    if (!apiKey.trim()) {
      setConfigOpen(true);
      return;
    }
    setTriggerBusy(true);
    const t0 = performance.now();
    try {
      const res = await fetch("/api/webhooks/iot/temperature", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          sensorId: "MERIDIAN-REEFER-09",
          shipmentRef: excRef.trim() || bookedRef || null,
          tempZone: "FROZEN",
          temperatureC: Number(iotTemp),
          humidityPct: 42,
        }),
      });
      const data = await res.json();
      pushLog({
        endpoint: "POST /api/webhooks/iot/temperature",
        status: res.status,
        latencyMs: Math.round(performance.now() - t0),
        summary: data.excursion
          ? `CRITICAL EXCURSION (${iotTemp}°C) flagged`
          : `Nominal sensor reading (${iotTemp}°C) recorded`,
        payloadPreview: JSON.stringify(data).slice(0, 260),
      });
    } finally {
      setTriggerBusy(false);
    }
  }

  async function queryMcpTradeMetrics() {
    if (!apiKey.trim()) {
      setConfigOpen(true);
      return;
    }
    setTriggerBusy(true);
    setMcpResult(null);
    const t0 = performance.now();
    try {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "get_trade_port_metrics",
            arguments: { entity: mcpCountry.trim() || "Nigeria" },
          },
        }),
      });
      const data = await res.json();
      const textOut = data.result?.content?.[0]?.text ?? JSON.stringify(data);
      setMcpResult(textOut);
      pushLog({
        endpoint: "POST /api/mcp (get_trade_port_metrics)",
        status: res.status,
        latencyMs: Math.round(performance.now() - t0),
        summary: res.ok ? `World Bank / IMF metrics for ${mcpCountry}` : "MCP call failed",
        payloadPreview: textOut.slice(0, 260),
      });
    } finally {
      setTriggerBusy(false);
    }
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text || chatBusy) return;
    setChatInput("");
    setChatTurns((prev) => [...prev, { role: "visitor", text, at: new Date().toLocaleTimeString() }]);

    if (!widgetSiteKey.trim()) {
      setChatTurns((prev) => [
        ...prev,
        {
          role: "agent",
          text: "Paste your Website Chat Site Key in the top Connection Bar (from LogisOps → Customers → Support Hub → Website Chat Widget) to talk live to your workspace's AI Support Agent!",
          at: new Date().toLocaleTimeString(),
        },
      ]);
      setConfigOpen(true);
      return;
    }

    setChatBusy(true);
    const t0 = performance.now();
    try {
      const res = await fetch("/api/widget/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          siteKey: widgetSiteKey.trim(),
          visitorId,
          visitorName: customerName.trim() || "Meridian Visitor",
          text,
        }),
      });
      const data = await res.json();
      pushLog({
        endpoint: "POST /api/widget/chat",
        status: res.status,
        latencyMs: Math.round(performance.now() - t0),
        summary: res.ok ? "AI Customer Support replied live" : (data.error ?? "Chat error"),
        payloadPreview: JSON.stringify(data).slice(0, 260),
      });
      setChatTurns((prev) => [
        ...prev,
        {
          role: "agent",
          text: data.reply || data.error || "Message received by our operations team.",
          at: new Date().toLocaleTimeString(),
        },
      ]);
    } catch {
      setChatTurns((prev) => [
        ...prev,
        { role: "agent", text: "Could not reach AI Support endpoint.", at: new Date().toLocaleTimeString() },
      ]);
    } finally {
      setChatBusy(false);
    }
  }

  const cleanTg = telegramUsername.replace(/^@/, "").trim();
  const cleanWa = whatsappNumber.replace(/[^\d]/g, "").trim();

  return (
    <div style={{ minHeight: "100vh", background: "#f8fafc", color: "#0f172a" }}>
      {/* Enterprise Logistics Brand Header */}
      <header
        style={{
          background: "#0b1120",
          color: "#f8fafc",
          borderBottom: "1px solid #1e293b",
          position: "sticky",
          top: 0,
          zIndex: 30,
        }}
      >
        <div
          style={{
            maxWidth: 1200,
            margin: "0 auto",
            padding: "0.875rem 1.25rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: "linear-gradient(135deg, #059669, #2563eb)",
                display: "grid",
                placeItems: "center",
              }}
            >
              <Ship size={18} color="#fff" />
            </span>
            <div>
              <div style={{ fontWeight: 700, fontSize: "0.95rem", letterSpacing: "-0.015em" }}>
                Meridian Global Freight
              </div>
              <div style={{ fontSize: "0.72rem", color: "#94a3b8" }}>
                Live Customer Website · Powered by LogisOps AI Operating Layer
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() => setConfigOpen((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                height: 34,
                padding: "0 0.75rem",
                borderRadius: 999,
                border: connectionStatus?.ok ? "1px solid #10b981" : "1px solid #334155",
                background: connectionStatus?.ok ? "rgba(16,185,129,0.14)" : "#1e293b",
                color: connectionStatus?.ok ? "#34d399" : "#e2e8f0",
                fontSize: "0.78rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <Plug size={13} />
              <span>{connectionStatus?.ok ? "Connected to LogisOps" : "Connect Workspace"}</span>
            </button>
            <Link
              href="/"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                height: 34,
                padding: "0 0.85rem",
                borderRadius: 999,
                background: "#059669",
                color: "#fff",
                textDecoration: "none",
                fontSize: "0.78rem",
                fontWeight: 600,
              }}
            >
              <span>Open LogisOps Control Tower</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {/* Collapsible Live Workspace Connection Bar */}
        {configOpen ? (
          <div style={{ background: "#111827", borderTop: "1px solid #1e293b", padding: "1rem 1.25rem" }}>
            <div style={{ maxWidth: 1200, margin: "0 auto", display: "grid", gap: 10 }}>
              <div style={{ fontSize: "0.8rem", color: "#cbd5e1" }}>
                Connect this external company website to your LogisOps workspace using your{" "}
                <strong>Connector API Key</strong> (Settings → Integrations &amp; EDI) and optional{" "}
                <strong>Website Chat Site Key</strong>, <strong>Telegram Bot</strong>, and <strong>WhatsApp</strong>.
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                  gap: 10,
                }}
              >
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="LogisOps Connector API Key (Bearer)"
                  style={{
                    height: 36,
                    padding: "0 0.75rem",
                    borderRadius: 8,
                    border: "1px solid #334155",
                    background: "#0b1120",
                    color: "#f8fafc",
                    fontSize: "0.8125rem",
                  }}
                />
                <input
                  value={widgetSiteKey}
                  onChange={(e) => setWidgetSiteKey(e.target.value)}
                  placeholder="Website Chat Site Key (optional)"
                  style={{
                    height: 36,
                    padding: "0 0.75rem",
                    borderRadius: 8,
                    border: "1px solid #334155",
                    background: "#0b1120",
                    color: "#f8fafc",
                    fontSize: "0.8125rem",
                  }}
                />
                <input
                  value={telegramUsername}
                  onChange={(e) => setTelegramUsername(e.target.value)}
                  placeholder="Telegram Bot @username (optional)"
                  style={{
                    height: 36,
                    padding: "0 0.75rem",
                    borderRadius: 8,
                    border: "1px solid #334155",
                    background: "#0b1120",
                    color: "#f8fafc",
                    fontSize: "0.8125rem",
                  }}
                />
                <input
                  value={whatsappNumber}
                  onChange={(e) => setWhatsappNumber(e.target.value)}
                  placeholder="WhatsApp number e.g. 2348012345678"
                  style={{
                    height: 36,
                    padding: "0 0.75rem",
                    borderRadius: 8,
                    border: "1px solid #334155",
                    background: "#0b1120",
                    color: "#f8fafc",
                    fontSize: "0.8125rem",
                  }}
                />
                <button
                  type="button"
                  onClick={testConnection}
                  style={{
                    height: 36,
                    borderRadius: 8,
                    border: "none",
                    background: "#2563eb",
                    color: "#fff",
                    fontWeight: 600,
                    fontSize: "0.8125rem",
                    cursor: "pointer",
                  }}
                >
                  Save &amp; Test Live Connection
                </button>
              </div>
              {connectionStatus ? (
                <div
                  style={{
                    fontSize: "0.8rem",
                    color: connectionStatus.ok ? "#34d399" : "#f87171",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <CheckCircle2 size={14} /> {connectionStatus.text}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {/* Main Content */}
      <main style={{ maxWidth: 1200, margin: "0 auto", padding: "2rem 1.25rem 4rem", display: "grid", gap: "1.75rem" }}>
        {/* Hero Banner + Instant Public Tracking */}
        <section
          style={{
            background: "linear-gradient(135deg, #0f172a 0%, #1e293b 100%)",
            color: "#f8fafc",
            borderRadius: 18,
            padding: "2.25rem 2rem",
            display: "grid",
            gap: "1.25rem",
          }}
        >
          <div style={{ display: "grid", gap: 8, maxWidth: 720 }}>
            <span
              style={{
                display: "inline-flex",
                width: "fit-content",
                alignItems: "center",
                gap: 6,
                padding: "0.2rem 0.65rem",
                borderRadius: 999,
                background: "rgba(16,185,129,0.16)",
                color: "#34d399",
                fontSize: "0.75rem",
                fontWeight: 600,
              }}
            >
              <Sparkles size={13} /> Autonomous Freight, Customs &amp; Last-Mile Network
            </span>
            <h1 style={{ margin: 0, fontSize: "clamp(1.65rem, 3vw, 2.35rem)", letterSpacing: "-0.025em", color: "#fff" }}>
              Ship Cargo Globally. Track Every Milestone Live.
            </h1>
            <p style={{ margin: 0, color: "#cbd5e1", fontSize: "0.95rem", lineHeight: 1.55 }}>
              Every booking, tracking lookup, exception alert, IoT temperature reading, and customer chat on this
              website flows in real time into your LogisOps Control Tower and AI Orchestrator.
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <div style={{ display: "flex", flex: "1 1 320px", maxWidth: 460, gap: 8 }}>
              <input
                value={trackRef}
                onChange={(e) => setTrackRef(e.target.value)}
                placeholder="Track shipment reference (e.g. LG-43221)"
                style={{
                  flex: 1,
                  height: 42,
                  padding: "0 0.9rem",
                  borderRadius: 10,
                  border: "1px solid #334155",
                  background: "#0b1120",
                  color: "#fff",
                  fontSize: "0.875rem",
                }}
              />
              <button
                type="button"
                disabled={trackBusy}
                onClick={() => void lookupTracking()}
                style={{
                  height: 42,
                  padding: "0 1.1rem",
                  borderRadius: 10,
                  border: "none",
                  background: "#059669",
                  color: "#fff",
                  fontWeight: 600,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Search size={15} /> Track
              </button>
            </div>

            {cleanTg ? (
              <a
                href={`https://t.me/${encodeURIComponent(cleanTg)}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  height: 42,
                  padding: "0 1rem",
                  borderRadius: 10,
                  background: "#0ea5e9",
                  color: "#fff",
                  textDecoration: "none",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Send size={14} /> Telegram Bot (@{cleanTg})
              </a>
            ) : null}

            {cleanWa ? (
              <a
                href={`https://wa.me/${encodeURIComponent(cleanWa)}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  height: 42,
                  padding: "0 1rem",
                  borderRadius: 10,
                  background: "#16a34a",
                  color: "#fff",
                  textDecoration: "none",
                  fontWeight: 600,
                  fontSize: "0.85rem",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <MessageCircle size={14} /> WhatsApp Support
              </a>
            ) : null}
          </div>

          {trackError ? (
            <div style={{ fontSize: "0.85rem", color: "#fca5a5" }}>{trackError}</div>
          ) : null}

          {tracking ? (
            <div
              style={{
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.12)",
                borderRadius: 12,
                padding: "1rem 1.25rem",
                display: "grid",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <strong>
                  {tracking.reference} · {tracking.originCity} → {tracking.destinationCity}
                </strong>
                <span
                  style={{
                    padding: "0.15rem 0.6rem",
                    borderRadius: 999,
                    background: "#059669",
                    color: "#fff",
                    fontSize: "0.75rem",
                    fontWeight: 600,
                  }}
                >
                  {tracking.state}
                </span>
              </div>
              <div style={{ fontSize: "0.82rem", color: "#cbd5e1" }}>
                {tracking.cargoSummary ?? "Freight"} · {tracking.weightKg ?? "—"} kg ·{" "}
                {tracking.packageCount ?? 1} pkg(s) · Carrier Workspace: {tracking.orgName}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                {tracking.timeline.slice(-5).map((ev, idx) => (
                  <span
                    key={`${ev.label}-${idx}`}
                    style={{
                      fontSize: "0.74rem",
                      padding: "0.2rem 0.55rem",
                      borderRadius: 6,
                      background: "rgba(15,23,42,0.7)",
                      border: "1px solid #334155",
                      color: "#e2e8f0",
                    }}
                  >
                    {ev.label}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </section>

        {/* Row 1: Book Order Webhook + Live AI Customer Support Chat */}
        <div className="sec-grid-2">
          <form onSubmit={submitBooking} className="sec-card">
            <div className="sec-card-head">
              <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Package size={16} color="#059669" /> Book Freight Order (Live Webhook → LogisOps)
              </h2>
              <p>
                Fires <code>POST /api/v1/ingest</code> directly into your LogisOps workspace and wakes the Gemini
                Neon Orchestrator to plan &amp; allocate automatically.
              </p>
            </div>
            <div className="sec-form-body">
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Customer / Company Name</span>
                  <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="e.g. Zenith Pharma Ltd" required />
                </label>
                <label className="sec-field">
                  <span>Customer Email</span>
                  <input type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="ops@zenithpharma.com" />
                </label>
              </div>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Origin City</span>
                  <input value={originCity} onChange={(e) => setOriginCity(e.target.value)} required />
                </label>
                <label className="sec-field">
                  <span>Destination City</span>
                  <input value={destinationCity} onChange={(e) => setDestinationCity(e.target.value)} required />
                </label>
              </div>
              <label className="sec-field">
                <span>Cargo Description</span>
                <input value={cargoDesc} onChange={(e) => setCargoDesc(e.target.value)} required />
              </label>
              <div className="sec-row-3">
                <label className="sec-field">
                  <span>Weight (kg)</span>
                  <input type="number" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} required />
                </label>
                <label className="sec-field">
                  <span>Units</span>
                  <input type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                </label>
                <label className="sec-field">
                  <span>Mode</span>
                  <select value={mode} onChange={(e) => setMode(e.target.value as "ROAD" | "AIR" | "SEA")}>
                    <option value="ROAD">Road Freight</option>
                    <option value="AIR">Air Freight</option>
                    <option value="SEA">Ocean Freight</option>
                  </select>
                </label>
              </div>
              <div className="sec-row-2">
                <label className="sec-field">
                  <span>Incoterm (2020)</span>
                  <select value={incoterm} onChange={(e) => setIncoterm(e.target.value)}>
                    <option value="DAP">DAP — Delivered at Place</option>
                    <option value="DDP">DDP — Delivered Duty Paid</option>
                    <option value="FCA">FCA — Free Carrier</option>
                    <option value="CIF">CIF — Cost, Insurance &amp; Freight</option>
                  </select>
                </label>
                <label className="sec-field">
                  <span>HS Code (optional)</span>
                  <input value={hsCode} onChange={(e) => setHsCode(e.target.value)} placeholder="e.g. 8471.30" />
                </label>
              </div>
              <button type="submit" disabled={bookingBusy} className="btn btn-primary sec-submit">
                <Truck size={15} /> {bookingBusy ? "Sending Order Webhook…" : "Book Shipment via LogisOps API"}
              </button>
              {bookingMsg ? (
                <div
                  style={{
                    padding: "0.75rem 0.9rem",
                    borderRadius: 10,
                    fontSize: "0.82rem",
                    background: bookingMsg.ok ? "rgba(16,185,129,0.1)" : "rgba(239,68,68,0.1)",
                    color: bookingMsg.ok ? "#065f46" : "#991b1b",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <span>{bookingMsg.text}</span>
                  {bookedRef ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void lookupTracking(bookedRef)}
                    >
                      Track {bookedRef}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </form>

          {/* Live AI Website Chat Widget */}
          <div className="sec-card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
            <div>
              <div className="sec-card-head">
                <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <MessageCircle size={16} color="#2563eb" /> Live AI Customer Support Chat
                </h2>
                <p>
                  Connects directly to <code>POST /api/widget/chat</code> — answers tracking, customs &amp; Incoterms
                  questions or books orders conversationally.
                </p>
              </div>
              <div
                style={{
                  marginTop: 12,
                  height: 290,
                  overflowY: "auto",
                  display: "grid",
                  gap: 8,
                  alignContent: "start",
                  padding: "0.75rem",
                  borderRadius: 10,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                }}
              >
                {chatTurns.map((t, i) => (
                  <div
                    key={i}
                    style={{
                      justifySelf: t.role === "visitor" ? "end" : "start",
                      maxWidth: "85%",
                      padding: "0.6rem 0.85rem",
                      borderRadius: 12,
                      fontSize: "0.84rem",
                      lineHeight: 1.45,
                      background: t.role === "visitor" ? "#0f172a" : "#ffffff",
                      color: t.role === "visitor" ? "#ffffff" : "#0f172a",
                      border: t.role === "visitor" ? "none" : "1px solid #e2e8f0",
                    }}
                  >
                    {t.text}
                  </div>
                ))}
                {chatBusy ? (
                  <div style={{ fontSize: "0.78rem", color: "#64748b" }}>Meridian AI Support is typing…</div>
                ) : null}
                <div ref={chatEndRef} />
              </div>
            </div>

            <form onSubmit={sendChat} style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask: 'What is DAP Incoterm?' or 'Book 20kg Lagos to Abuja'"
                style={{
                  flex: 1,
                  height: 40,
                  padding: "0 0.8rem",
                  borderRadius: 9,
                  border: "1px solid #cbd5e1",
                  fontSize: "0.85rem",
                }}
              />
              <button type="submit" disabled={chatBusy} className="btn btn-primary">
                <Send size={14} /> Send
              </button>
            </form>
          </div>
        </div>

        {/* Row 2: Partner Exception Webhook, IoT Cold-Chain Sensor & MCP Trade Intelligence */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "1.25rem" }}>
          <div className="sec-card">
            <div className="sec-card-head">
              <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <AlertTriangle size={15} color="#dc2626" /> Carrier / Customs Exception Webhook
              </h2>
              <p>Simulate an external partner pushing a delay or customs hold into LogisOps.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Shipment Ref</span>
                <input value={excRef} onChange={(e) => setExcRef(e.target.value)} placeholder="e.g. LG-43221" />
              </label>
              <label className="sec-field">
                <span>Incident Summary</span>
                <input value={excSummary} onChange={(e) => setExcSummary(e.target.value)} />
              </label>
              <button type="button" disabled={triggerBusy} onClick={() => void fireExceptionWebhook()} className="btn btn-ghost sec-submit">
                Fire Exception Webhook
              </button>
            </div>
          </div>

          <div className="sec-card">
            <div className="sec-card-head">
              <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Snowflake size={15} color="#0284c7" /> IoT Cold-Chain Sensor Webhook
              </h2>
              <p>Push a live freezer sensor reading to <code>/api/webhooks/iot/temperature</code>.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Freezer Temp (°C — triggers excursion above -15°C)</span>
                <input type="number" step="0.1" value={iotTemp} onChange={(e) => setIotTemp(e.target.value)} />
              </label>
              <button type="button" disabled={triggerBusy} onClick={() => void fireIotTempWebhook()} className="btn btn-ghost sec-submit">
                Send IoT Sensor Ping
              </button>
            </div>
          </div>

          <div className="sec-card">
            <div className="sec-card-head">
              <h2 style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Globe size={15} color="#059669" /> Live MCP Trade Intelligence
              </h2>
              <p>Query World Bank LPI, tariffs &amp; IMF PortWatch via <code>POST /api/mcp</code>.</p>
            </div>
            <div className="sec-form-body">
              <label className="sec-field">
                <span>Country or Port</span>
                <input value={mcpCountry} onChange={(e) => setMcpCountry(e.target.value)} placeholder="Nigeria, United States, Singapore" />
              </label>
              <button type="button" disabled={triggerBusy} onClick={() => void queryMcpTradeMetrics()} className="btn btn-primary sec-submit">
                Query MCP Trade Metrics
              </button>
              {mcpResult ? (
                <pre
                  style={{
                    margin: 0,
                    padding: 10,
                    borderRadius: 8,
                    background: "#0f172a",
                    color: "#e2e8f0",
                    fontSize: "0.72rem",
                    maxHeight: 150,
                    overflow: "auto",
                  }}
                >
                  {mcpResult}
                </pre>
              ) : null}
            </div>
          </div>
        </div>

        {/* Row 3: Live Webhook & API Activity Inspector */}
        <section className="sec-card">
          <div className="sec-card-head">
            <div className="sec-card-title-row">
              <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Terminal size={15} /> Live Webhook &amp; API Activity Inspector
              </h2>
              <span className="badge info">
                <Activity size={11} /> {logs.length} call(s)
              </span>
            </div>
            <p>Watch real HTTP requests, latencies, and LogisOps responses in real time as you test above.</p>
          </div>
          {logs.length === 0 ? (
            <div className="sec-empty">
              <strong>No webhook calls fired yet</strong>
              <p>Connect your Connector API Key above and book a shipment, track a reference, or fire an IoT ping.</p>
            </div>
          ) : (
            <div className="sec-list">
              {logs.map((l) => (
                <div key={l.id} className="sec-item">
                  <div className="sec-item-main">
                    <strong>
                      {l.endpoint} · {l.summary}
                    </strong>
                    <span className="font-mono">{l.payloadPreview}</span>
                  </div>
                  <div className="sec-item-actions">
                    <span className={`badge ${l.status >= 200 && l.status < 300 ? "ok" : "bad"}`}>
                      HTTP {l.status} · {l.latencyMs}ms
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
