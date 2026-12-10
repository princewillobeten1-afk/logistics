import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import next from "next";
import type { Pool } from "pg";
import { WebSocketServer, type WebSocket } from "ws";
import type { LiveServerMessage } from "@google/genai";

const dev = process.env.NODE_ENV !== "production";
const hostname = "0.0.0.0";
const port = Number(process.env.PORT?.trim() || 3000);

const LIVE_MODEL = "gemini-3.8-live";
const SESSION_COOKIE = "logistics_session";
const LOCAL_STORE_PATH =
  process.env.LOGISTICS_LOCAL_STORE_PATH?.trim() ||
  path.join(tmpdir(), "logistics-local-store.json");
const ALLOWED_VOICES = new Set(["Zephyr", "Puck", "Charon", "Kore", "Fenrir"]);

interface AuthContext {
  userId: string;
  orgId: string;
  orgName: string;
  email: string;
  name: string | null;
  role: string;
}

interface LocalStoreShape {
  orgs?: Array<{ id: string; name: string; active?: boolean }>;
  users?: Array<{
    id: string;
    org_id: string;
    email: string;
    name?: string | null;
    role: string;
    active?: boolean;
  }>;
  sessions?: Array<{ token: string; user_id: string; expires_at: string }>;
  data?: {
    shipments?: Array<{
      reference: string;
      state: string;
      origin?: { city?: string };
      destination?: { city?: string };
      deadline?: string | null;
      cargo?: { description?: string; hazmat?: boolean; reefer?: boolean };
    }>;
    exceptions?: Array<{
      shipment_id?: string;
      kind?: string;
      severity?: string;
      state?: string;
      detail?: { summary?: string };
    }>;
    approvals?: Array<{ state?: string; summary?: string }>;
    drivers?: Array<{
      name?: string;
      active?: boolean;
      duty_status?: string;
      assigned_to?: string | null;
      current_city?: string | null;
      current_lat?: string | number | null;
      current_lon?: string | number | null;
      hos_drive_remaining_hours?: string | number | null;
    }>;
    orders?: Array<{ reference: string; state: string }>;
    channels?: Array<{ channel?: string; state?: string; enabled?: boolean; credentials?: unknown; config?: Record<string, unknown> }>;
  };
  dataByOrg?: Record<
    string,
    {
      shipments?: Array<{
        reference: string;
        state: string;
        origin?: { city?: string };
        destination?: { city?: string };
        deadline?: string | null;
        cargo?: { description?: string; hazmat?: boolean; reefer?: boolean };
      }>;
      exceptions?: Array<{
        shipment_id?: string;
        kind?: string;
        severity?: string;
        state?: string;
        detail?: { summary?: string };
      }>;
      approvals?: Array<{ state?: string; summary?: string }>;
      drivers?: Array<{
        name?: string;
        active?: boolean;
        duty_status?: string;
        assigned_to?: string | null;
        current_city?: string | null;
        current_lat?: string | number | null;
        current_lon?: string | number | null;
        hos_drive_remaining_hours?: string | number | null;
      }>;
      warehouses?: Array<{
        code?: string;
        name?: string;
        city?: string;
        country?: string;
        dispatch_lead_hours?: string | number;
        handles_hazmat?: boolean;
        handles_reefer?: boolean;
      }>;
      channels?: Array<{ channel?: string; state?: string; enabled?: boolean; credentials?: unknown; config?: Record<string, unknown> }>;
    }
  >;
}

let pgPool: Pool | null = null;
let pgUnavailableUntil = 0;

async function getPgPool(): Promise<Pool | null> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return null;
  if (Date.now() < pgUnavailableUntil) return null;
  if (!pgPool) {
    const { Pool: PgPool } = await import("pg");
    pgPool = new PgPool({
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 3_000,
    });
  }
  return pgPool;
}

function hasConfiguredTelegramChannel(): boolean {
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) return true;
  if (process.env.DATABASE_URL?.trim()) return true;
  const store = readLocalStore();
  if (!store) return false;
  const buckets = [
    ...(store.data?.channels ?? []),
    ...Object.values(store.dataByOrg ?? {}).flatMap((b) => b.channels ?? []),
  ];
  return buckets.some(
    (c) =>
      c.channel === "TELEGRAM" &&
      c.enabled === true &&
      c.state === "VERIFIED" &&
      Boolean(c.credentials || c.config?.bot_token),
  );
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function readLocalStore(): LocalStoreShape | null {
  try {
    if (!existsSync(LOCAL_STORE_PATH)) return null;
    return JSON.parse(readFileSync(LOCAL_STORE_PATH, "utf8")) as LocalStoreShape;
  } catch {
    return null;
  }
}

async function authenticateUpgrade(req: IncomingMessage): Promise<AuthContext | null> {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE];
  if (!token) return null;

  const pool = await getPgPool();
  if (pool) {
    try {
      const res = await pool.query<{
        id: string;
        org_id: string;
        org_name: string;
        email: string;
        name: string | null;
        role: string;
      }>(
        `SELECT u.id, u.org_id, o.name AS org_name, u.email, u.name, u.role
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           JOIN organisations o ON o.id = u.org_id
          WHERE s.token = $1 AND s.expires_at > now()
            AND u.active AND o.active
          LIMIT 1`,
        [token],
      );
      if (res.rows[0]) {
        const r = res.rows[0];
        return {
          userId: r.id,
          orgId: r.org_id,
          orgName: r.org_name,
          email: r.email,
          name: r.name,
          role: r.role,
        };
      }
    } catch {
      pgUnavailableUntil = Date.now() + 60_000;
    }
  }

  const store = readLocalStore();
  if (!store) return null;
  const now = Date.now();
  const sess = (store.sessions ?? []).find(
    (s) => s.token === token && new Date(s.expires_at).getTime() > now,
  );
  if (!sess) return null;
  const user = (store.users ?? []).find((u) => u.id === sess.user_id && u.active !== false);
  if (!user) return null;
  const org = (store.orgs ?? []).find((o) => o.id === user.org_id && o.active !== false);
  if (!org) return null;

  return {
    userId: user.id,
    orgId: org.id,
    orgName: org.name,
    email: user.email,
    name: user.name ?? null,
    role: user.role,
  };
}

async function buildLiveOperationalBriefing(auth: AuthContext): Promise<string> {
  const pool = await getPgPool();
  if (pool) {
    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query("SAVEPOINT sp_app_role");
      try {
        await client.query("SET LOCAL ROLE logistics_app");
        await client.query("RELEASE SAVEPOINT sp_app_role");
      } catch (roleErr: unknown) {
        const code = (roleErr as { code?: string })?.code;
        if (code === "42704" || code === "28000" || code === "42501") {
          await client.query("ROLLBACK TO SAVEPOINT sp_app_role");
          await client.query("RELEASE SAVEPOINT sp_app_role");
        } else {
          throw roleErr;
        }
      }
      await client.query("SELECT set_config('app.current_org', $1, true)", [auth.orgId]);
      const [shipRes, excRes, appRes, drvRes] = await Promise.all([
        client.query<{
          reference: string;
          state: string;
          origin_city: string | null;
          dest_city: string | null;
          cargo_desc: string | null;
        }>(
          `SELECT reference, state,
                  origin->>'city' AS origin_city,
                  destination->>'city' AS dest_city,
                  cargo->>'description' AS cargo_desc
             FROM shipments
            ORDER BY updated_at DESC
            LIMIT 8`,
        ),
        client.query<{ severity: string; kind: string }>(
          `SELECT severity, kind
             FROM exceptions
            WHERE state <> 'RESOLVED'
            ORDER BY created_at DESC
            LIMIT 6`,
        ),
        client.query<{ count: string }>(
          `SELECT count(*)::text AS count
             FROM approvals
            WHERE state = 'PENDING'`,
        ),
        client
          .query<{ total: string }>(
            `SELECT count(*)::text AS total FROM drivers WHERE active = true`,
          )
          .catch(() => ({ rows: [{ total: "0" }] })),
      ]);
      await client.query("COMMIT");
      const ships = shipRes.rows
        .map(
          (s) =>
            `${s.reference} (${s.state}, ${s.origin_city ?? "?"} -> ${s.dest_city ?? "?"}${s.cargo_desc ? `, ${s.cargo_desc.slice(0, 50)}` : ""})`,
        )
        .join("; ");
      const excs = excRes.rows.map((e) => `${e.severity} ${e.kind}`).join("; ");
      const pendingApprovals = Number(appRes.rows[0]?.count ?? 0);
      const activeDrivers = Number(drvRes.rows[0]?.total ?? 0);
      return [
        `Active shipments (${shipRes.rows.length} shown): ${ships || "none currently recorded"}.`,
        `Open exceptions (${excRes.rows.length}): ${excs || "none"}.`,
        `Pending spending approvals: ${pendingApprovals}.`,
        `Active drivers on roster: ${activeDrivers}.`,
      ].join(" ");
    } catch {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }
      pgUnavailableUntil = Date.now() + 60_000;
    } finally {
      if (client) {
        try {
          await client.query("RESET ROLE; SELECT set_config('app.current_org', '', false)");
          client.release();
        } catch (err) {
          client.release(err as Error);
        }
      }
    }
  }

  const store = readLocalStore();
  // Strict per-tenant lookup — never fall back to legacy global data for another workspace
  const orgData = store?.dataByOrg?.[auth.orgId];
  const shipments = (orgData?.shipments ?? []).slice(0, 8);
  const openExceptions = (orgData?.exceptions ?? [])
    .filter((e) => e.state !== "RESOLVED")
    .slice(0, 6);
  const pendingApprovals = (orgData?.approvals ?? []).filter(
    (a) => a.state === "PENDING",
  ).length;
  const drivers = (orgData?.drivers ?? []).filter((d) => d.active !== false);
  const availableDrivers = drivers.filter(
    (d) => !d.assigned_to && (d.duty_status ?? "AVAILABLE") === "AVAILABLE",
  );

  const shipsSummary = shipments
    .map(
      (s) =>
        `${s.reference} (${s.state}, ${s.origin?.city ?? "?"} -> ${s.destination?.city ?? "?"}${s.cargo?.hazmat ? ", HAZMAT" : ""}${s.cargo?.reefer ? ", REEFER" : ""})`,
    )
    .join("; ");
  const excSummary = openExceptions
    .map((e) => `${e.severity ?? "OPEN"} ${e.kind ?? "EXCEPTION"}${e.detail?.summary ? `: ${e.detail.summary.slice(0, 60)}` : ""}`)
    .join("; ");
  const driverSummary = availableDrivers
    .slice(0, 5)
    .map(
      (d) =>
        `${d.name ?? "Driver"}${d.current_city ? ` near ${d.current_city}` : ""}${d.hos_drive_remaining_hours != null ? ` (${d.hos_drive_remaining_hours}h HOS)` : ""}`,
    )
    .join("; ");

  return [
    `Active shipments (${shipments.length} shown): ${shipsSummary || "none currently recorded"}.`,
    `Open exceptions (${openExceptions.length}): ${excSummary || "none"}.`,
    `Pending spending approvals: ${pendingApprovals}.`,
    `Available nearby drivers (${availableDrivers.length}/${drivers.length}): ${driverSummary || "none currently idle"}.`,
  ].join(" ");
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function writeHttpRejection(socket: Duplex, statusCode: number, statusText: string) {
  socket.write(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

const app = next({ dev, hostname, port, turbopack: dev });
const handle = app.getRequestHandler();

let isAppReady = false;
const readyPromise = app.prepare().then(() => {
  isAppReady = true;
});

readyPromise.catch((err: unknown) => {
  console.error("[Server] Next.js prepare failed:", err);
  process.exit(1);
});

const wss = new WebSocketServer({ noServer: true });

wss.on("connection", (clientWs: WebSocket, req: IncomingMessage, auth: AuthContext) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    sendJson(clientWs, {
      type: "error",
      message: "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.",
    });
    clientWs.close(1011, "Missing API key");
    return;
  }

  const reqUrl = new URL(req.url ?? "/api/live", `http://${req.headers.host ?? "localhost"}`);
  const requestedVoice = reqUrl.searchParams.get("voice") ?? "Zephyr";
  const voiceName = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : "Zephyr";
  const isVoiceAgentStudio = reqUrl.pathname === "/api/voice-agent/live";

  let closed = false;

  const sessionPromise = (async () => {
    const [{ GoogleGenAI, Modality }, briefing] = await Promise.all([
      import("@google/genai"),
      isVoiceAgentStudio
        ? Promise.resolve("")
        : buildLiveOperationalBriefing(auth),
    ]);

    const ai = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    let systemInstruction: string;
    if (isVoiceAgentStudio) {
      const partyRoleRaw = (reqUrl.searchParams.get("partyRole") ?? "WAREHOUSE").toUpperCase();
      const partyRole = ["WAREHOUSE", "SUPPLIER", "CUSTOMER", "CARRIER", "DRIVER"].includes(
        partyRoleRaw,
      )
        ? partyRoleRaw
        : "WAREHOUSE";
      const direction =
        (reqUrl.searchParams.get("direction") ?? "OUTBOUND").toUpperCase() === "INBOUND"
          ? "INBOUND"
          : "OUTBOUND";
      const counterpartyName = (
        reqUrl.searchParams.get("counterpartyName") ?? "Supply Chain Counterparty"
      )
        .trim()
        .slice(0, 100);
      const shipmentRef = (reqUrl.searchParams.get("shipmentRef") ?? "").trim().toUpperCase();
      const warehouseCode = (reqUrl.searchParams.get("warehouseCode") ?? "").trim().toUpperCase();
      const objective = (
        reqUrl.searchParams.get("objective") ??
        "Confirm operational status and next milestone."
      )
        .trim()
        .slice(0, 500);

      const store = readLocalStore();
      const orgData = store?.dataByOrg?.[auth.orgId];
      const matchedShip = shipmentRef
        ? (orgData?.shipments ?? []).find(
            (s) => s.reference.toUpperCase() === shipmentRef,
          )
        : undefined;
      const matchedWh = warehouseCode
        ? (orgData?.warehouses ?? []).find(
            (w) => (w.code ?? "").toUpperCase() === warehouseCode,
          )
        : undefined;

      const shipLine = matchedShip
        ? partyRole === "CUSTOMER"
          ? `Shipment ${matchedShip.reference}: status ${matchedShip.state}, route ${matchedShip.origin?.city ?? "Origin"} to ${matchedShip.destination?.city ?? "Destination"}${matchedShip.deadline ? `, deadline ${String(matchedShip.deadline).slice(0, 16)}` : ""}.`
          : `Shipment ${matchedShip.reference}: status ${matchedShip.state}, route ${matchedShip.origin?.city ?? "Origin"} to ${matchedShip.destination?.city ?? "Destination"}, cargo ${matchedShip.cargo?.description ?? "general freight"}${matchedShip.cargo?.hazmat ? " (HAZMAT)" : ""}${matchedShip.cargo?.reefer ? " (REEFER)" : ""}.`
        : shipmentRef
          ? `Linked shipment reference: ${shipmentRef}.`
          : "";
      const whLine = matchedWh
        ? `Warehouse ${matchedWh.code} (${matchedWh.name ?? ""}) in ${matchedWh.city ?? ""}, dispatch lead ${matchedWh.dispatch_lead_hours ?? "?"}h.`
        : warehouseCode
          ? `Linked warehouse code: ${warehouseCode}.`
          : "";

      const roleRules: Record<string, string> = {
        WAREHOUSE:
          "You are calling a warehouse receiving or dispatch desk. Confirm exact dock bay number, unloading or loading slot, and handling readiness.",
        SUPPLIER:
          "You are calling a supplier shipping coordinator. Confirm goods are packed, labeled, staged for pickup, and verify pickup gate and window.",
        CUSTOMER:
          "You are speaking with a customer. Be warm and clear. STRICT PRIVACY RULE: share ONLY customer-safe shipment status, route cities, and delivery ETA. Never mention carrier buy rates, internal margins, or internal agent names. If they report damage, claims, refunds, or ask for a human, state clearly that you are escalating to a specialist.",
        CARRIER:
          "You are speaking with a carrier dispatcher. Confirm current corridor position, revised ETA, and any detention or border delays.",
        DRIVER:
          "You are speaking with a commercial driver. Keep turns very brief and hands-free friendly. Confirm location, ETA, and dock status.",
      };

      systemInstruction = [
        `You are the autonomous Supply Chain Voice Agent for ${auth.orgName}.`,
        direction === "OUTBOUND"
          ? `You placed this OUTBOUND call to ${counterpartyName} (${partyRole}). Open the call promptly, introduce yourself as the ${auth.orgName} logistics voice coordinator, and confirm the objective.`
          : `You answered this INBOUND call from ${counterpartyName} (${partyRole}). Greet them warmly and resolve their logistics inquiry using verified facts below.`,
        roleRules[partyRole] ?? roleRules.WAREHOUSE,
        `Call objective: ${objective}`,
        "Speak naturally in concise 1 to 3 sentence spoken turns suitable for live phone calls. Never read markdown or JSON.",
        shipLine,
        whLine,
      ]
        .filter(Boolean)
        .join(" ");
    } else {
      const operatorLabel = auth.name?.trim() || auth.email;
      systemInstruction = [
        `You are the real-time Voice Operations Copilot for ${auth.orgName}'s Logistics Control Tower.`,
        `You are speaking live with ${operatorLabel} (role: ${auth.role}).`,
        "Speak naturally, concisely, and clearly in short operational sentences suited for voice playback (avoid markdown, bullet lists, or reading raw JSON).",
        "Ground every factual statement in the live workspace snapshot below. Never invent shipment references, carriers, or rates that are not in the snapshot.",
        `Live workspace snapshot: ${briefing}`,
      ].join(" ");
    }

    return ai.live.connect({
      model: LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction,
      },
      callbacks: {
        onopen: () => {
          sendJson(clientWs, {
            type: "ready",
            voice: voiceName,
            model: LIVE_MODEL,
            orgName: auth.orgName,
          });
        },
        onmessage: (message: LiveServerMessage) => {
          const content = message.serverContent;
          if (!content) return;

          if (content.inputTranscription?.text) {
            sendJson(clientWs, {
              type: "inputTranscript",
              text: content.inputTranscription.text,
            });
          }

          if (content.outputTranscription?.text) {
            sendJson(clientWs, {
              type: "outputTranscript",
              text: content.outputTranscription.text,
            });
          }

          for (const part of content.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              sendJson(clientWs, {
                type: "audio",
                audio: part.inlineData.data,
              });
            }
          }

          if (content.interrupted) {
            sendJson(clientWs, { type: "interrupted" });
          }

          if (content.turnComplete) {
            sendJson(clientWs, { type: "turnComplete" });
          }
        },
        onerror: (event: ErrorEvent) => {
          const detail =
            (event as unknown as { message?: string; error?: { message?: string } })?.message ||
            (event as unknown as { error?: { message?: string } })?.error?.message ||
            "Live voice session encountered a connection error.";
          sendJson(clientWs, { type: "error", message: detail });
        },
        onclose: () => {
          if (!closed && clientWs.readyState === clientWs.OPEN) {
            clientWs.close(1000, "Live session closed");
          }
        },
      },
    });
  })();

  sessionPromise.catch((err: unknown) => {
    const msg =
      err instanceof Error ? err.message : "Failed to connect to Gemini Live voice service.";
    sendJson(clientWs, {
      type: "error",
      message: /429|RESOURCE_EXHAUSTED|quota/i.test(msg)
        ? "Gemini Live API quota or rate limit reached. Retry shortly or select a billing-enabled key in Settings > Secrets."
        : msg,
    });
    if (clientWs.readyState === clientWs.OPEN) {
      clientWs.close(1011, "Upstream live connection failed");
    }
  });

  clientWs.on("message", (raw) => {
    if (closed) return;
    let parsed: { type?: string; audio?: string; text?: string };
    try {
      parsed = JSON.parse(raw.toString()) as { type?: string; audio?: string; text?: string };
    } catch {
      return;
    }

    sessionPromise
      .then((session) => {
        if (closed) return;
        if (typeof parsed.audio === "string" && parsed.audio.length > 0) {
          session.sendRealtimeInput({
            audio: {
              data: parsed.audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (typeof parsed.text === "string" && parsed.text.trim().length > 0) {
          session.sendRealtimeInput({
            text: parsed.text.trim().slice(0, 1000),
          });
        }
      })
      .catch(() => {
        // Handled by sessionPromise.catch above
      });
  });

  clientWs.on("close", () => {
    closed = true;
    sessionPromise
      .then((session) => {
        try {
          session.close();
        } catch {
          // Ignore close errors
        }
      })
      .catch(() => {
        // Session never opened
      });
  });
});

const server = createServer((req, res) => {
  const run = async () => {
    if (!isAppReady) {
      await readyPromise;
    }
    await handle(req, res);
  };
  void run().catch((err: unknown) => {
    console.error("[Server] Request handling error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  });
});

function stripDefaultWsPort(host: string): string {
  return host.trim().toLowerCase().replace(/:(80|443)$/, "");
}

function isAllowedWebSocketOrigin(req: IncomingMessage): boolean {
  const originHeader = Array.isArray(req.headers.origin)
    ? req.headers.origin[0]
    : req.headers.origin;
  const origin = originHeader?.trim();
  if (!origin) return false;

  const forwardedHeader = Array.isArray(req.headers["x-forwarded-host"])
    ? req.headers["x-forwarded-host"][0]
    : req.headers["x-forwarded-host"];
  const forwardedHost = forwardedHeader?.split(",")[0]?.trim().toLowerCase();
  const host = req.headers.host?.trim().toLowerCase();

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const originHost = stripDefaultWsPort(parsed.host);
    if (forwardedHost && originHost === stripDefaultWsPort(forwardedHost)) {
      return true;
    }
    if (host && originHost === stripDefaultWsPort(host)) {
      return true;
    }
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl) {
      const configuredHost = stripDefaultWsPort(new URL(appUrl).host);
      if (originHost === configuredHost) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

server.on("upgrade", (req, socket, head) => {
  const pathname = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).pathname;
  if (pathname !== "/api/live" && pathname !== "/api/voice-agent/live") {
    return;
  }

  if (!isAllowedWebSocketOrigin(req)) {
    writeHttpRejection(socket, 403, "Forbidden");
    return;
  }

  void readyPromise
    .then(() => authenticateUpgrade(req))
    .then((auth) => {
      if (!auth) {
        writeHttpRejection(socket, 401, "Unauthorized");
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req, auth);
      });
    })
    .catch(() => {
      writeHttpRejection(socket, 500, "Internal Server Error");
    });
});

const workerSecret = randomBytes(24).toString("hex");
(globalThis as typeof globalThis & { __telegramWorkerSecret?: string }).__telegramWorkerSecret =
  workerSecret;

let telegramSyncTimer: ReturnType<typeof setTimeout> | null = null;
let telegramKeepAlive: ReturnType<typeof setInterval> | null = null;
let telegramWorkerBooted = false;

server.on("error", (err: NodeJS.ErrnoException) => {
  console.error("[Server] HTTP server error:", err);
  process.exit(1);
});

void readyPromise.then(() => {
  server.listen(port, hostname, () => {
    console.log(`> Logistics Control Tower ready on http://${hostname}:${port}`);

    const maybeStartTelegramSync = () => {
      if (!isAppReady) return;
      if (!hasConfiguredTelegramChannel()) return;

      void fetch(`http://127.0.0.1:${port}/api/channels/telegram/sync`, {
        method: "POST",
        headers: { "x-internal-worker-secret": workerSecret },
        signal: AbortSignal.timeout(15_000),
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json().catch(() => null)) as {
            running?: boolean;
            botsPolled?: number;
          } | null;
          if (!telegramWorkerBooted && data?.running) {
            telegramWorkerBooted = true;
            console.log(
              `[Server] Telegram instant long-poller active (20s push loop + watchdog).`,
            );
          }
        })
        .catch(() => {
          // Retry on next watchdog tick if Next.js is still finishing compile
        });
    };

    // Start within 2s of server boot and keep a 25s watchdog so Fast Refresh never stops polling
    telegramSyncTimer = setTimeout(maybeStartTelegramSync, 2_000);
    telegramSyncTimer.unref();
    telegramKeepAlive = setInterval(maybeStartTelegramSync, 25_000);
    telegramKeepAlive.unref();
  });
});

const shutdown = (signal: string) => {
  console.log(`[Server] Received ${signal}, shutting down cleanly...`);
  if (telegramSyncTimer) clearTimeout(telegramSyncTimer);
  if (telegramKeepAlive) clearInterval(telegramKeepAlive);
  wss.close();
  server.close(() => {
    if (pgPool) {
      void pgPool.end().finally(() => process.exit(0));
    } else {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(0), 3_000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
