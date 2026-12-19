import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { Pool, type PoolClient, type QueryResult } from "pg";

import {
  createEmptyOperationalState,
  reviveOperationalStateDates,
  type OperationalState,
} from "./local-store";

// Next dev reloads modules on every edit; without a global the pool would be
// recreated per reload and leak connections until Postgres refuses new ones.
const globalForPg = globalThis as unknown as {
  logisticsPool?: Pool;
  logisticsLocalStore?: LocalStore;
  logisticsLocalMtimeMs?: number;
  pgUnavailableUntil?: number;
};

const LOCAL_STORE_PATH =
  process.env.LOGISTICS_LOCAL_STORE_PATH?.trim() ||
  "/tmp/logistics-local-store.json";

type LocalOrg = {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  created_at?: Date;
  webhook_token?: string | null;
  intake_api_key_hash?: string | null;
  intake_api_key_prefix?: string | null;
  whatsapp_phone_number_id?: string | null;
  whatsapp_verify_token?: string | null;
  whatsapp_app_secret_sealed?: string | null;
  telegram_webhook_secret_hash?: string | null;
};

type LocalPlatformAuthEvent = {
  id: string;
  action: string;
  actor: string;
  detail: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Date;
};

type LocalUser = {
  id: string;
  org_id: string;
  email: string;
  password_hash: string;
  role: string;
  name: string | null;
  active: boolean;
  departments: string[];
  branch_codes: string[];
  last_login_at: Date | null;
  created_at?: Date;
};

type LocalSession = {
  token: string;
  user_id: string;
  expires_at: Date;
  ip_address: string | null;
  user_agent: string | null;
};

type LocalReset = {
  token: string;
  user_id: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
  ip_address: string | null;
};

type LocalInvitation = {
  id: string;
  org_id: string;
  token_hash: string;
  email: string;
  role: string;
  departments: string[];
  branch_codes: string[];
  invited_by: string | null;
  expires_at: Date;
  accepted_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
};

type LocalWebhookDelivery = {
  id: string;
  org_id: string;
  channel: string;
  delivery_id: string;
  received_at: Date;
  expires_at?: Date | null;
};

type LocalRateLimitRow = {
  org_id: string;
  bucket: string;
  window_start_ms: number;
  hit_count: number;
  expires_at_ms: number;
};

type LocalPlatformTicket = {
  id: string;
  ticket_ref: string;
  status: string;
  category: string;
  priority: string;
  contact_name: string | null;
  contact_email: string;
  org_id: string | null;
  org_name: string | null;
  user_id: string | null;
  page_path: string;
  summary: string;
  transcript: Array<{ role: string; text: string; at?: string }>;
  created_at: Date;
};

type LocalStore = {
  orgs: LocalOrg[];
  users: LocalUser[];
  sessions: LocalSession[];
  resets: LocalReset[];
  invitations: LocalInvitation[];
  platformSupportTickets: LocalPlatformTicket[];
  tacticsByOrg: Record<string, Record<string, unknown>>;
  configsByOrg: Record<string, Record<string, unknown>>;
  thirdPartyClientsByOrg: Record<string, Array<Record<string, unknown>>>;
  internationalFreightByOrg: Record<string, Array<Record<string, unknown>>>;
  rateLimits: LocalRateLimitRow[];
  webhookDeliveries: LocalWebhookDelivery[];
  platformAuthEvents?: LocalPlatformAuthEvent[];
  revokedSessionTokens: string[];
  revokedBeforeByUser: Record<string, number>;
  /** Strict per-workspace operational partitions keyed by verified orgId. */
  dataByOrg: Record<string, OperationalState>;
  /** Held only when pre-migration legacy data exists before the first org is registered. */
  pendingLegacyData?: OperationalState | null;
};

function hasOperationalRecords(state: OperationalState | undefined | null): boolean {
  if (!state) return false;
  return (
    state.shipments.length > 0 ||
    state.orders.length > 0 ||
    state.customers.length > 0 ||
    state.warehouses.length > 0 ||
    state.carriers.length > 0 ||
    state.conveyances.length > 0 ||
    state.drivers.length > 0 ||
    state.documents.length > 0 ||
    state.integrationConnectors.length > 0
  );
}

function reviveLocalStore(raw: unknown): LocalStore {
  const parsed = (raw ?? {}) as Partial<LocalStore> & { data?: Partial<OperationalState> };
  const orgs: LocalOrg[] = Array.isArray(parsed.orgs)
    ? parsed.orgs.map((o) => ({
        ...o,
        created_at: o.created_at ? new Date(o.created_at) : undefined,
        webhook_token: o.webhook_token ?? randomBytes(18).toString("hex"),
      }))
    : [];

  const dataByOrg: Record<string, OperationalState> = {};
  if (parsed.dataByOrg && typeof parsed.dataByOrg === "object") {
    for (const [orgId, bucket] of Object.entries(parsed.dataByOrg)) {
      if (orgId && bucket && typeof bucket === "object") {
        dataByOrg[orgId] = reviveOperationalStateDates(bucket);
      }
    }
  }

  // Safe non-destructive migration: assign any pre-existing legacy unscoped `data`
  // bucket to the first active workspace while keeping all subsequent workspaces clean.
  let pendingLegacyData: OperationalState | null = parsed.pendingLegacyData
    ? reviveOperationalStateDates(parsed.pendingLegacyData)
    : null;
  if (parsed.data && typeof parsed.data === "object") {
    const legacy = reviveOperationalStateDates(parsed.data);
    if (hasOperationalRecords(legacy)) {
      const firstOrg = orgs[0];
      if (firstOrg) {
        if (!dataByOrg[firstOrg.id] || !hasOperationalRecords(dataByOrg[firstOrg.id])) {
          dataByOrg[firstOrg.id] = legacy;
        }
      } else if (!pendingLegacyData) {
        pendingLegacyData = legacy;
      }
    }
  }

  return {
    orgs,
    users: Array.isArray(parsed.users)
      ? parsed.users.map((u) => ({
          ...u,
          departments: Array.isArray(u.departments) ? u.departments : [],
          branch_codes: Array.isArray(u.branch_codes) ? u.branch_codes : [],
          last_login_at: u.last_login_at ? new Date(u.last_login_at) : null,
          created_at: u.created_at ? new Date(u.created_at) : new Date(),
        }))
      : [],
    sessions: Array.isArray(parsed.sessions)
      ? parsed.sessions.map((s) => ({
          ...s,
          expires_at: new Date(s.expires_at),
        }))
      : [],
    resets: Array.isArray(parsed.resets)
      ? parsed.resets.map((r) => ({
          ...r,
          expires_at: new Date(r.expires_at),
          created_at: new Date(r.created_at),
          used_at: r.used_at ? new Date(r.used_at) : null,
        }))
      : [],
    invitations: Array.isArray(parsed.invitations)
      ? parsed.invitations.map((inv) => ({
          ...inv,
          departments: Array.isArray(inv.departments) ? inv.departments : [],
          branch_codes: Array.isArray(inv.branch_codes) ? inv.branch_codes : [],
          expires_at: new Date(inv.expires_at),
          accepted_at: inv.accepted_at ? new Date(inv.accepted_at) : null,
          revoked_at: inv.revoked_at ? new Date(inv.revoked_at) : null,
          created_at: new Date(inv.created_at),
        }))
      : [],
    platformSupportTickets: Array.isArray(parsed.platformSupportTickets)
      ? parsed.platformSupportTickets.map((t) => ({
          ...t,
          transcript: Array.isArray(t.transcript) ? t.transcript : [],
          created_at: new Date(t.created_at),
        }))
      : [],
    tacticsByOrg:
      parsed.tacticsByOrg && typeof parsed.tacticsByOrg === "object"
        ? parsed.tacticsByOrg
        : {},
    configsByOrg:
      parsed.configsByOrg && typeof parsed.configsByOrg === "object"
        ? parsed.configsByOrg
        : {},
    thirdPartyClientsByOrg:
      parsed.thirdPartyClientsByOrg && typeof parsed.thirdPartyClientsByOrg === "object"
        ? parsed.thirdPartyClientsByOrg
        : {},
    internationalFreightByOrg:
      parsed.internationalFreightByOrg && typeof parsed.internationalFreightByOrg === "object"
        ? parsed.internationalFreightByOrg
        : {},
    rateLimits: Array.isArray(parsed.rateLimits)
      ? parsed.rateLimits.filter(
          (r) => r && typeof r.org_id === "string" && typeof r.bucket === "string",
        )
      : [],
    webhookDeliveries: Array.isArray(parsed.webhookDeliveries)
      ? parsed.webhookDeliveries.map((d) => ({
          ...d,
          received_at: new Date(d.received_at),
          expires_at: d.expires_at ? new Date(d.expires_at) : null,
        }))
      : [],
    platformAuthEvents: Array.isArray(parsed.platformAuthEvents)
      ? parsed.platformAuthEvents.map((ev) => ({
          ...ev,
          created_at: new Date(ev.created_at),
        }))
      : [],
    revokedSessionTokens: Array.isArray(parsed.revokedSessionTokens)
      ? parsed.revokedSessionTokens.filter((t): t is string => typeof t === "string").slice(0, 500)
      : [],
    revokedBeforeByUser:
      parsed.revokedBeforeByUser && typeof parsed.revokedBeforeByUser === "object"
        ? (parsed.revokedBeforeByUser as Record<string, number>)
        : {},
    dataByOrg,
    pendingLegacyData,
  };
}

function getOrCreateOrgBucket(store: LocalStore, orgId: string): OperationalState {
  if (!store.dataByOrg[orgId]) {
    store.dataByOrg[orgId] = createEmptyOperationalState();
  }
  return store.dataByOrg[orgId];
}

function getLocalStore(): LocalStore {
  try {
    if (existsSync(LOCAL_STORE_PATH)) {
      const mtimeMs = statSync(LOCAL_STORE_PATH).mtimeMs;
      if (
        !globalForPg.logisticsLocalStore ||
        globalForPg.logisticsLocalMtimeMs !== mtimeMs
      ) {
        const parsed = JSON.parse(readFileSync(LOCAL_STORE_PATH, "utf8"));
        globalForPg.logisticsLocalStore = reviveLocalStore(parsed);
        globalForPg.logisticsLocalMtimeMs = mtimeMs;
      }
    }
  } catch {
    // Fall back to in-memory store if temp file read fails
  }

  if (!globalForPg.logisticsLocalStore) {
    globalForPg.logisticsLocalStore = {
      orgs: [],
      users: [],
      sessions: [],
      resets: [],
      invitations: [],
      platformSupportTickets: [],
      tacticsByOrg: {},
      configsByOrg: {},
      thirdPartyClientsByOrg: {},
      internationalFreightByOrg: {},
      rateLimits: [],
      webhookDeliveries: [],
      platformAuthEvents: [],
      revokedSessionTokens: [],
      revokedBeforeByUser: {},
      dataByOrg: {},
      pendingLegacyData: null,
    };
  }
  return globalForPg.logisticsLocalStore;
}

function saveLocalStore(store: LocalStore): void {
  globalForPg.logisticsLocalStore = store;
  try {
    writeFileSync(LOCAL_STORE_PATH, JSON.stringify(store), "utf8");
    globalForPg.logisticsLocalMtimeMs = statSync(LOCAL_STORE_PATH).mtimeMs;
  } catch {
    // Ignore disk write issues in read-only environments
  }
}

const INACTIVE_STATES = new Set(["CLOSED", "CANCELLED", "FAILED"]);
const TERMINAL_OR_DELIVERED = new Set([
  "DELIVERED",
  "POD_VERIFIED",
  "CLOSED",
  "CANCELLED",
  "FAILED",
]);

function localQuery(
  text: string,
  params: unknown[] = [],
  scopedOrgId: string | null = null,
): QueryResult<Record<string, unknown>> {
  const sql = text.trim();
  const store = getLocalStore();

  const ok = (rows: Record<string, unknown>[], rowCount = rows.length) =>
    ({
      rows,
      rowCount,
      command: "SELECT",
      oid: 0,
      fields: [],
    }) as QueryResult<Record<string, unknown>>;

  // Session / role setup statements
  if (
    /^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE\s+SAVEPOINT|ROLLBACK\s+TO\s+SAVEPOINT|SET LOCAL ROLE|SET ROLE|RESET ROLE|SELECT set_config)/i.test(
      sql,
    )
  ) {
    return ok([], 0);
  }

  // Current session lookup (includes department & branch scope)
  if (/FROM sessions s\s+JOIN users u/i.test(sql)) {
    const token = String(params[0] ?? "");
    const now = Date.now();
    const session = store.sessions.find(
      (s) => s.token === token && s.expires_at.getTime() > now,
    );
    if (!session) return ok([]);
    const user = store.users.find((u) => u.id === session.user_id && u.active);
    if (!user) return ok([]);
    const org = store.orgs.find((o) => o.id === user.org_id && o.active);
    if (!org) return ok([]);
    return ok([
      {
        id: user.id,
        org_id: user.org_id,
        org_name: org.name,
        email: user.email,
        name: user.name,
        role: user.role,
        departments: user.departments ?? [],
        branch_codes: user.branch_codes ?? [],
      },
    ]);
  }

  // User sign-in lookup
  if (/FROM users u JOIN organisations o[\s\S]*lower\(u\.email\)/i.test(sql)) {
    const email = String(params[0] ?? "").toLowerCase();
    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user) return ok([]);
    const org = store.orgs.find((o) => o.id === user.org_id);
    if (!org) return ok([]);
    return ok([
      {
        id: user.id,
        org_id: user.org_id,
        org_name: org.name,
        email: user.email,
        name: user.name,
        role: user.role,
        departments: user.departments ?? [],
        branch_codes: user.branch_codes ?? [],
        active: user.active,
        org_active: org.active,
        password_hash: user.password_hash,
      },
    ]);
  }

  // Organisation lookup by webhook_token, intake_api_key_hash, whatsapp_phone_number_id, or id
  if (/FROM organisations WHERE webhook_token = \$1/i.test(sql)) {
    const tok = String(params[0] ?? "");
    const org = store.orgs.find((o) => o.active && o.webhook_token === tok);
    return org ? ok([org as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM organisations WHERE intake_api_key_hash = \$1/i.test(sql)) {
    const hash = String(params[0] ?? "");
    const org = store.orgs.find((o) => o.active && o.intake_api_key_hash === hash);
    return org ? ok([org as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM organisations WHERE whatsapp_phone_number_id = \$1/i.test(sql)) {
    const phoneId = String(params[0] ?? "");
    const org = store.orgs.find((o) => o.active && o.whatsapp_phone_number_id === phoneId);
    return org ? ok([org as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM organisations WHERE id = \$1/i.test(sql)) {
    const id = String(params[0] ?? "");
    const org = store.orgs.find((o) => o.id === id);
    return org ? ok([org as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/UPDATE organisations\s+SET[\s\S]*WHERE id = \$/i.test(sql)) {
    const orgId = String(params[params.length - 1] ?? "");
    const org = store.orgs.find((o) => o.id === orgId);
    if (!org) return ok([], 0);
    if (/^\s*UPDATE organisations\s+SET\s+name\s*=\s*\$1/i.test(sql)) {
      const nextName = String(params[0] ?? "").trim();
      if (nextName) org.name = nextName;
    }
    if (/webhook_token\s*=\s*\$1/i.test(sql)) {
      org.webhook_token = params[0] != null ? String(params[0]) : org.webhook_token;
    }
    if (/intake_api_key_hash\s*=\s*\$1/i.test(sql)) {
      org.intake_api_key_hash = params[0] != null ? String(params[0]) : null;
      org.intake_api_key_prefix = params[1] != null ? String(params[1]) : null;
    }
    if (/whatsapp_phone_number_id\s*=\s*\$1/i.test(sql)) {
      org.whatsapp_phone_number_id = params[0] != null ? String(params[0]) : null;
      org.whatsapp_verify_token = params[1] != null ? String(params[1]) : null;
      org.whatsapp_app_secret_sealed = params[2] != null ? String(params[2]) : null;
    }
    if (/telegram_webhook_secret_hash\s*=\s*\$1/i.test(sql)) {
      org.telegram_webhook_secret_hash = params[0] != null ? String(params[0]) : null;
    }
    saveLocalStore(store);
    return ok([org as unknown as Record<string, unknown>], 1);
  }

  // Active organisations listing (used only by per-org background poller)
  if (/FROM organisations\b/i.test(sql) && !/WHERE slug/i.test(sql) && !/JOIN/i.test(sql)) {
    const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
    const limit = limitMatch ? Number(limitMatch[1]) : 25;
    const activeOnly = /active\s*=\s*true/i.test(sql);
    const orgs = (activeOnly ? store.orgs.filter((o) => o.active) : store.orgs).slice(0, limit);
    return ok(orgs.map((o) => ({ id: o.id, name: o.name })));
  }

  // Unique org slug check
  if (/FROM organisations WHERE slug = \$1/i.test(sql)) {
    const slug = String(params[0] ?? "");
    const n = store.orgs.filter((o) => o.slug === slug).length;
    return ok([{ n: String(n) }]);
  }

  // Insert organisation (safely inherits pendingLegacyData ONLY for the first org)
  if (/INSERT INTO organisations/i.test(sql)) {
    const isFirstOrg = store.orgs.length === 0;
    const org: LocalOrg = {
      id: randomUUID(),
      name: String(params[0] ?? ""),
      slug: String(params[1] ?? ""),
      active: true,
      created_at: new Date(),
      webhook_token: randomBytes(18).toString("hex"),
      intake_api_key_hash: null,
      intake_api_key_prefix: null,
      whatsapp_phone_number_id: null,
      whatsapp_verify_token: null,
      whatsapp_app_secret_sealed: null,
      telegram_webhook_secret_hash: null,
    };
    store.orgs.push(org);
    if (isFirstOrg && store.pendingLegacyData && hasOperationalRecords(store.pendingLegacyData)) {
      store.dataByOrg[org.id] = store.pendingLegacyData;
      store.pendingLegacyData = null;
    } else {
      store.dataByOrg[org.id] = createEmptyOperationalState();
    }
    saveLocalStore(store);
    return ok([{ id: org.id, name: org.name, webhook_token: org.webhook_token }], 1);
  }

  // Insert user (supports both signup ADMIN and invited members with role/departments/branch_codes)
  if (/INSERT INTO users/i.test(sql)) {
    const email = String(params[1] ?? "").toLowerCase();
    if (store.users.some((u) => u.email.toLowerCase() === email)) {
      const err = new Error(
        "duplicate key value violates unique constraint",
      ) as Error & {
        code?: string;
        constraint?: string;
      };
      err.code = "23505";
      err.constraint = "users_email_idx";
      throw err;
    }
    const explicitRole = /VALUES\s*\(\s*\$1\s*,\s*\$2\s*,\s*\$3\s*,\s*\$4/i.test(sql);
    const role = explicitRole ? String(params[3] ?? "VIEWER") : "ADMIN";
    const name = explicitRole
      ? (params[4] != null ? String(params[4]) : null)
      : (params[3] != null ? String(params[3]) : null);
    const departments = explicitRole && Array.isArray(params[5]) ? params[5].map(String) : [];
    const branchCodes = explicitRole && Array.isArray(params[6]) ? params[6].map(String) : [];
    const user: LocalUser = {
      id: randomUUID(),
      org_id: String(params[0] ?? ""),
      email,
      password_hash: String(params[2] ?? ""),
      role,
      name,
      active: true,
      departments,
      branch_codes: branchCodes,
      last_login_at: null,
      created_at: new Date(),
    };
    store.users.push(user);
    saveLocalStore(store);
    return ok(
      [
        {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          departments: user.departments,
          branch_codes: user.branch_codes,
        },
      ],
      1,
    );
  }

  // Org-scoped team members listing & updates
  if (/FROM users\s+WHERE org_id = \$1/i.test(sql)) {
    const orgId = String(params[0] ?? "");
    const members = store.users
      .filter((u) => u.org_id === orgId)
      .map((u) => ({
        id: u.id,
        org_id: u.org_id,
        email: u.email,
        name: u.name,
        role: u.role,
        active: u.active,
        departments: u.departments ?? [],
        branch_codes: u.branch_codes ?? [],
        last_login_at: u.last_login_at,
        created_at: u.created_at ?? new Date(),
      }));
    return ok(members as unknown as Record<string, unknown>[]);
  }

  if (/FROM users\s+WHERE id = \$1 AND org_id = \$2/i.test(sql)) {
    const userId = String(params[0] ?? "");
    const orgId = String(params[1] ?? "");
    const user = store.users.find((u) => u.id === userId && u.org_id === orgId);
    if (!user) return ok([]);
    return ok([
      {
        id: user.id,
        org_id: user.org_id,
        email: user.email,
        name: user.name,
        role: user.role,
        active: user.active,
        departments: user.departments ?? [],
        branch_codes: user.branch_codes ?? [],
        last_login_at: user.last_login_at,
        created_at: user.created_at ?? new Date(),
      } as unknown as Record<string, unknown>,
    ]);
  }

  if (/UPDATE users SET name = \$1\s+WHERE id = \$2 AND org_id = \$3/i.test(sql)) {
    const nextName = params[0] != null ? String(params[0]).trim() : null;
    const userId = String(params[1] ?? "");
    const orgId = String(params[2] ?? "");
    const user = store.users.find((u) => u.id === userId && u.org_id === orgId);
    if (!user) return ok([], 0);
    user.name = nextName || null;
    saveLocalStore(store);
    return ok([user as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE users SET role = \$1/i.test(sql)) {
    const role = String(params[0] ?? "VIEWER");
    const departments = Array.isArray(params[1]) ? params[1].map(String) : [];
    const branchCodes = Array.isArray(params[2]) ? params[2].map(String) : [];
    const active = Boolean(params[3]);
    const userId = String(params[4] ?? "");
    const orgId = String(params[5] ?? "");
    const user = store.users.find((u) => u.id === userId && u.org_id === orgId);
    if (!user) return ok([], 0);
    user.role = role;
    user.departments = departments;
    user.branch_codes = branchCodes;
    user.active = active;
    saveLocalStore(store);
    return ok([user as unknown as Record<string, unknown>], 1);
  }

  // Team invitations token lookup (public invite acceptance before session exists)
  if (/FROM team_invitations ti\s+JOIN organisations o/i.test(sql)) {
    const tokenHash = String(params[0] ?? "");
    const inv = store.invitations.find((i) => i.token_hash === tokenHash);
    if (!inv) return ok([]);
    const org = store.orgs.find((o) => o.id === inv.org_id && o.active);
    if (!org) return ok([]);
    return ok([
      {
        ...inv,
        org_name: org.name,
      } as unknown as Record<string, unknown>,
    ]);
  }

  if (/UPDATE team_invitations SET accepted_at = now\(\) WHERE id = \$1/i.test(sql)) {
    const id = String(params[0] ?? "");
    const inv = store.invitations.find((i) => i.id === id);
    if (!inv) return ok([], 0);
    inv.accepted_at = new Date();
    saveLocalStore(store);
    return ok([inv as unknown as Record<string, unknown>], 1);
  }

  // Insert session
  if (/INSERT INTO sessions/i.test(sql)) {
    store.sessions.push({
      token: String(params[0] ?? ""),
      user_id: String(params[1] ?? ""),
      expires_at:
        params[2] instanceof Date ? params[2] : new Date(String(params[2])),
      ip_address: params[3] != null ? String(params[3]) : null,
      user_agent: params[4] != null ? String(params[4]) : null,
    });
    saveLocalStore(store);
    return ok([], 1);
  }

  if (/UPDATE users SET last_login_at/i.test(sql)) {
    const id = String(params[0] ?? "");
    const user = store.users.find((u) => u.id === id);
    if (user) {
      user.last_login_at = new Date();
      saveLocalStore(store);
    }
    return ok([], user ? 1 : 0);
  }

  if (/DELETE FROM sessions WHERE token = \$1/i.test(sql)) {
    const token = String(params[0] ?? "");
    const before = store.sessions.length;
    store.sessions = store.sessions.filter((s) => s.token !== token);
    if (token && !store.revokedSessionTokens.includes(token)) {
      store.revokedSessionTokens.unshift(token);
      if (store.revokedSessionTokens.length > 500) {
        store.revokedSessionTokens = store.revokedSessionTokens.slice(0, 500);
      }
    }
    saveLocalStore(store);
    return ok([], before - store.sessions.length);
  }

  if (/DELETE FROM sessions WHERE user_id = \$1/i.test(sql)) {
    const userId = String(params[0] ?? "");
    const before = store.sessions.length;
    const removedTokens = store.sessions
      .filter((s) => s.user_id === userId)
      .map((s) => s.token);
    store.sessions = store.sessions.filter((s) => s.user_id !== userId);
    for (const tok of removedTokens) {
      if (tok && !store.revokedSessionTokens.includes(tok)) {
        store.revokedSessionTokens.unshift(tok);
      }
    }
    if (store.revokedSessionTokens.length > 500) {
      store.revokedSessionTokens = store.revokedSessionTokens.slice(0, 500);
    }
    if (userId) {
      store.revokedBeforeByUser[userId] = Date.now();
    }
    saveLocalStore(store);
    return ok([], before - store.sessions.length);
  }

  // Password resets (count only unused, unexpired tokens inside cooldown window)
  if (/FROM password_resets[\s\S]*created_at >/i.test(sql)) {
    const userId = String(params[0] ?? "");
    const mins = Number(params[1] ?? 5);
    const now = Date.now();
    const cutoff = now - mins * 60_000;
    const n = store.resets.filter(
      (r) =>
        r.user_id === userId &&
        r.used_at === null &&
        r.expires_at.getTime() > now &&
        r.created_at.getTime() > cutoff,
    ).length;
    return ok([{ n: String(n) }]);
  }

  if (/INSERT INTO password_resets/i.test(sql)) {
    store.resets.push({
      token: String(params[0] ?? ""),
      user_id: String(params[1] ?? ""),
      expires_at:
        params[2] instanceof Date ? params[2] : new Date(String(params[2])),
      used_at: null,
      created_at: new Date(),
      ip_address: params[3] != null ? String(params[3]) : null,
    });
    saveLocalStore(store);
    return ok([], 1);
  }

  if (/FROM password_resets pr JOIN users u/i.test(sql)) {
    const token = String(params[0] ?? "");
    const reset = store.resets.find((r) => r.token === token);
    if (!reset) return ok([]);
    const user = store.users.find((u) => u.id === reset.user_id);
    if (!user) return ok([]);
    return ok([
      {
        user_id: reset.user_id,
        used_at: reset.used_at,
        expires_at: reset.expires_at,
        org_id: user.org_id,
        email: user.email,
      },
    ]);
  }

  if (/UPDATE users SET password_hash = \$1/i.test(sql)) {
    const hash = String(params[0] ?? "");
    const userId = String(params[1] ?? "");
    const user = store.users.find((u) => u.id === userId);
    if (user) {
      user.password_hash = hash;
      saveLocalStore(store);
    }
    return ok([], user ? 1 : 0);
  }

  if (/UPDATE password_resets SET used_at/i.test(sql)) {
    const token = String(params[0] ?? "");
    const reset = store.resets.find((r) => r.token === token);
    if (reset) {
      reset.used_at = new Date();
      saveLocalStore(store);
    }
    return ok([], reset ? 1 : 0);
  }

  // Connector API key authentication (searches across org buckets by unguessable 256-bit key hash)
  if (/FROM\s+integration_connectors\s+WHERE\s+api_key_hash\s*=\s*\$1/i.test(sql)) {
    const hash = String(params[0] ?? "");
    for (const bucket of Object.values(store.dataByOrg)) {
      const found = bucket.integrationConnectors.find((c) => c.api_key_hash === hash);
      if (found) {
        return ok([found as unknown as Record<string, unknown>], 1);
      }
    }
    return ok([]);
  }

  // Platform-level support escalation tickets (system-level, separate from tenant customer inbox)
  if (/INSERT\s+INTO\s+platform_support_tickets/i.test(sql)) {
    let parsedTranscript: Array<{ role: string; text: string; at?: string }> = [];
    const rawT = params[10];
    if (typeof rawT === "string") {
      try {
        const arr = JSON.parse(rawT);
        if (Array.isArray(arr)) parsedTranscript = arr;
      } catch {
        parsedTranscript = [];
      }
    } else if (Array.isArray(rawT)) {
      parsedTranscript = rawT;
    }

    const row: LocalPlatformTicket = {
      id: randomUUID(),
      ticket_ref: String(params[0] ?? ""),
      status: String(params[1] ?? "OPEN"),
      category: String(params[2] ?? "GENERAL"),
      priority: String(params[3] ?? "NORMAL"),
      contact_name: params[4] != null ? String(params[4]) : null,
      contact_email: String(params[5] ?? ""),
      org_id: params[6] != null ? String(params[6]) : null,
      org_name: params[7] != null ? String(params[7]) : null,
      user_id: params[8] != null ? String(params[8]) : null,
      page_path: String(params[9] ?? "/"),
      summary: String(params[11] ?? ""),
      transcript: parsedTranscript,
      created_at: new Date(),
    };
    store.platformSupportTickets.unshift(row);
    if (store.platformSupportTickets.length > 500) {
      store.platformSupportTickets = store.platformSupportTickets.slice(0, 500);
    }
    saveLocalStore(store);
    return ok([row as unknown as Record<string, unknown>], 1);
  }

  if (/FROM\s+platform_support_tickets\b/i.test(sql)) {
    const userId = params[0] != null ? String(params[0]) : null;
    const orgId = params[1] != null ? String(params[1]) : null;
    const limit = Math.max(1, Math.min(Number(params[2] ?? 10), 50));
    const rows = store.platformSupportTickets
      .filter((t) => {
        if (userId && t.user_id === userId) return true;
        if (orgId && t.org_id === orgId) return true;
        return false;
      })
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit);
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  // DDL no-ops in local store mode
  if (/^(CREATE|ALTER)\s+(?:TABLE|INDEX)/i.test(sql)) {
    return ok([], 0);
  }

  // ---------------- STRICT TENANT ISOLATION BOUNDARY ----------------
  // Mirrors PostgreSQL FORCE ROW LEVEL SECURITY: every operational table
  // requires a verified non-empty scopedOrgId. Missing orgId fails closed.
  if (!scopedOrgId) {
    if (/^(INSERT|UPDATE|DELETE)\b/i.test(sql)) {
      throw new Error(
        "Tenant isolation violation: cannot mutate operational data without a verified workspace context.",
      );
    }
    return ok([], 0);
  }

  const seed = getOrCreateOrgBucket(store, scopedOrgId);
  const shipById = (id: string | null | undefined) =>
    id ? seed.shipments.find((s) => s.id === id) : undefined;

  // Tenant-scoped team invitations CRUD
  if (/INSERT INTO team_invitations/i.test(sql)) {
    const inv: LocalInvitation = {
      id: randomUUID(),
      org_id: scopedOrgId,
      token_hash: String(params[0] ?? ""),
      email: String(params[1] ?? "").toLowerCase(),
      role: String(params[2] ?? "VIEWER"),
      departments: Array.isArray(params[3]) ? params[3].map(String) : [],
      branch_codes: Array.isArray(params[4]) ? params[4].map(String) : [],
      invited_by: params[5] != null ? String(params[5]) : null,
      expires_at:
        params[6] instanceof Date ? params[6] : new Date(String(params[6])),
      accepted_at: null,
      revoked_at: null,
      created_at: new Date(),
    };
    store.invitations.unshift(inv);
    saveLocalStore(store);
    return ok([inv as unknown as Record<string, unknown>], 1);
  }

  if (/FROM team_invitations\b/i.test(sql)) {
    const rows = store.invitations
      .filter((i) => i.org_id === scopedOrgId)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/UPDATE team_invitations SET revoked_at = now\(\)/i.test(sql)) {
    const id = String(params[0] ?? "");
    const inv = store.invitations.find((i) => i.id === id && i.org_id === scopedOrgId);
    if (!inv) return ok([], 0);
    inv.revoked_at = new Date();
    saveLocalStore(store);
    return ok([inv as unknown as Record<string, unknown>], 1);
  }

  // Tenant-scoped tactics state table
  if (/FROM tactics_state\b/i.test(sql)) {
    const payload = store.tacticsByOrg[scopedOrgId];
    return payload ? ok([{ payload }]) : ok([]);
  }

  if (/INSERT INTO tactics_state/i.test(sql)) {
    const rawPayload = params[0];
    let parsed: Record<string, unknown> = {};
    if (typeof rawPayload === "string") {
      try {
        parsed = JSON.parse(rawPayload) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    } else if (rawPayload && typeof rawPayload === "object") {
      parsed = rawPayload as Record<string, unknown>;
    }
    store.tacticsByOrg[scopedOrgId] = parsed;
    saveLocalStore(store);
    return ok([{ org_id: scopedOrgId, payload: parsed }], 1);
  }

  // Tenant-scoped webhook replay deduplication table with TTL expiration
  if (/DELETE FROM webhook_deliveries/i.test(sql)) {
    const now = Date.now();
    if (params.length >= 2) {
      const channel = String(params[0] ?? "");
      const deliveryId = String(params[1] ?? "");
      store.webhookDeliveries = store.webhookDeliveries.filter(
        (d) =>
          !(
            d.org_id === scopedOrgId &&
            d.channel === channel &&
            d.delivery_id === deliveryId &&
            d.expires_at &&
            d.expires_at.getTime() < now
          ),
      );
    } else {
      store.webhookDeliveries = store.webhookDeliveries.filter(
        (d) => !(d.org_id === scopedOrgId && d.expires_at && d.expires_at.getTime() < now),
      );
    }
    saveLocalStore(store);
    return ok([], 0);
  }

  if (/INSERT INTO webhook_deliveries/i.test(sql)) {
    const channel = String(params[0] ?? "");
    const deliveryId = String(params[1] ?? "");
    const expiresAt = params[2]
      ? new Date(String(params[2]))
      : new Date(Date.now() + 24 * 60 * 60 * 1000);
    const now = Date.now();
    // Prune expired entry for the same key before checking uniqueness
    store.webhookDeliveries = store.webhookDeliveries.filter(
      (d) => !(d.expires_at && d.expires_at.getTime() < now),
    );
    const exists = store.webhookDeliveries.some(
      (d) =>
        d.org_id === scopedOrgId &&
        d.channel === channel &&
        d.delivery_id === deliveryId,
    );
    if (exists) return ok([], 0);
    const rec: LocalWebhookDelivery = {
      id: randomUUID(),
      org_id: scopedOrgId,
      channel,
      delivery_id: deliveryId,
      received_at: new Date(),
      expires_at: expiresAt,
    };
    store.webhookDeliveries.unshift(rec);
    if (store.webhookDeliveries.length > 2000) {
      store.webhookDeliveries = store.webhookDeliveries.slice(0, 2000);
    }
    saveLocalStore(store);
    return ok([{ id: rec.id }], 1);
  }

  // Tenant-scoped 3PL Multi-Client Accounts (strictly inside a single tenant workspace)
  if (/FROM third_party_clients\b/i.test(sql)) {
    const list = [...(store.thirdPartyClientsByOrg[scopedOrgId] ?? [])].sort((a, b) => {
      const aActive = a.active !== false ? 1 : 0;
      const bActive = b.active !== false ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      return String(a.client_name ?? "").localeCompare(String(b.client_name ?? ""));
    });
    return ok(list);
  }

  if (/INSERT INTO third_party_clients\b/i.test(sql)) {
    const list = store.thirdPartyClientsByOrg[scopedOrgId] ?? [];
    const clientCode = String(params[0] ?? "").toUpperCase();
    const now = new Date();
    const existingIdx = list.findIndex(
      (r) => String(r.client_code ?? "").toUpperCase() === clientCode,
    );
    const row: Record<string, unknown> = {
      id: existingIdx >= 0 ? list[existingIdx].id : randomUUID(),
      org_id: scopedOrgId,
      client_code: clientCode,
      client_name: String(params[1] ?? ""),
      contact_email: params[2] != null ? String(params[2]) : null,
      sla_hours: Number(params[3] ?? 48),
      billing_model: String(params[4] ?? "HYBRID_STORAGE_PICK"),
      dedicated_warehouses: Array.isArray(params[5]) ? params[5] : [],
      sku_prefixes: Array.isArray(params[6]) ? params[6] : [],
      monthly_storage_rate_usd: Number(params[7] ?? 18.5),
      per_order_pick_fee_usd: Number(params[8] ?? 3.25),
      active: params[9] !== false,
      notes: params[10] != null ? String(params[10]) : null,
      created_at: existingIdx >= 0 ? list[existingIdx].created_at : now,
      updated_at: now,
    };
    if (existingIdx >= 0) {
      list[existingIdx] = row;
    } else {
      list.push(row);
    }
    store.thirdPartyClientsByOrg[scopedOrgId] = list;
    saveLocalStore(store);
    return ok([row], 1);
  }

  if (/UPDATE third_party_clients\b/i.test(sql)) {
    const list = store.thirdPartyClientsByOrg[scopedOrgId] ?? [];
    const code = String(params[0] ?? "").toUpperCase();
    const found = list.find((r) => String(r.client_code ?? "").toUpperCase() === code);
    if (!found) return ok([], 0);
    found.active = false;
    found.updated_at = new Date();
    saveLocalStore(store);
    return ok([{ id: found.id }], 1);
  }

  // Tenant-scoped International Freight & Customs Consignment Records
  if (/FROM international_freight_records\b/i.test(sql)) {
    const list = [...(store.internationalFreightByOrg[scopedOrgId] ?? [])].sort(
      (a, b) =>
        new Date(String(b.updated_at ?? 0)).getTime() -
        new Date(String(a.updated_at ?? 0)).getTime(),
    );
    return ok(list);
  }

  if (/INSERT INTO international_freight_records\b/i.test(sql)) {
    const list = store.internationalFreightByOrg[scopedOrgId] ?? [];
    const ref = String(params[0] ?? "").toUpperCase();
    const now = new Date();
    const existingIdx = list.findIndex(
      (r) => String(r.shipment_reference ?? "").toUpperCase() === ref,
    );
    const row: Record<string, unknown> = {
      id: existingIdx >= 0 ? list[existingIdx].id : randomUUID(),
      org_id: scopedOrgId,
      shipment_reference: ref,
      direction: String(params[1] ?? "EXPORT"),
      transport_mode: String(params[2] ?? "SEA"),
      incoterm: String(params[3] ?? "FOB"),
      container_or_waybill: String(params[4] ?? ""),
      origin_country: String(params[5] ?? ""),
      destination_country: String(params[6] ?? ""),
      port_of_loading: params[7] != null ? String(params[7]) : null,
      port_of_discharge: params[8] != null ? String(params[8]) : null,
      hs_codes: Array.isArray(params[9]) ? params[9] : [],
      declared_value_usd: Number(params[10] ?? 0),
      estimated_duty_usd: Number(params[11] ?? 0),
      customs_broker: params[12] != null ? String(params[12]) : null,
      clearance_status: String(params[13] ?? "PENDING_DOCS"),
      commercial_invoice_ready: Boolean(params[14]),
      packing_list_ready: Boolean(params[15]),
      certificate_of_origin_ready: Boolean(params[16]),
      milestone_note: params[17] != null ? String(params[17]) : null,
      updated_by: params[18] != null ? String(params[18]) : null,
      created_at: existingIdx >= 0 ? list[existingIdx].created_at : now,
      updated_at: now,
    };
    if (existingIdx >= 0) {
      list[existingIdx] = row;
    } else {
      list.unshift(row);
    }
    store.internationalFreightByOrg[scopedOrgId] = list;
    saveLocalStore(store);
    return ok([row], 1);
  }

  if (/UPDATE international_freight_records\b/i.test(sql)) {
    const list = store.internationalFreightByOrg[scopedOrgId] ?? [];
    const ref = String(params[0] ?? "").toUpperCase();
    const found = list.find(
      (r) => String(r.shipment_reference ?? "").toUpperCase() === ref,
    );
    if (!found) return ok([], 0);
    found.clearance_status = String(params[1] ?? found.clearance_status);
    if (params[2] != null) found.milestone_note = String(params[2]);
    if (params[3] != null) found.updated_by = String(params[3]);
    found.updated_at = new Date();
    saveLocalStore(store);
    return ok([found], 1);
  }

  // Tenant-scoped Supply Chain Voice Agent: voice_calls, voice_automation_rules, twilio_voice_configs
  if (/FROM voice_calls\b/i.test(sql)) {
    let rows = [...seed.voiceCalls];
    if (/WHERE id = \$1\b/i.test(sql)) {
      const id = String(params[0] ?? "");
      rows = rows.filter((c) => c.id === id);
    } else if (/WHERE twilio_call_sid = \$1\b/i.test(sql)) {
      const sid = String(params[0] ?? "");
      rows = rows.filter((c) => c.twilio_call_sid === sid);
    } else {
      rows.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
      const limitMatch = sql.match(/LIMIT\s+\$(\d+)/i);
      const limitVal = limitMatch
        ? Number(params[Number(limitMatch[1]) - 1] ?? 100)
        : 100;
      rows = rows.slice(0, Math.max(1, Math.min(limitVal, 250)));
    }
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/INSERT INTO voice_calls\b/i.test(sql)) {
    const parseJsonArr = <T,>(raw: unknown): T[] => {
      if (Array.isArray(raw)) return raw as T[];
      if (typeof raw === "string") {
        try {
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? (parsed as T[]) : [];
        } catch {
          return [];
        }
      }
      return [];
    };
    const parseJsonObj = (raw: unknown): Record<string, unknown> | null => {
      if (!raw) return null;
      if (typeof raw === "string") {
        try {
          const parsed = JSON.parse(raw);
          return parsed && typeof parsed === "object"
            ? (parsed as Record<string, unknown>)
            : null;
        } catch {
          return null;
        }
      }
      return typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    };
    const now = new Date();
    const rec = {
      id: String(params[0] ?? `vc-${randomUUID().slice(0, 10)}`),
      org_id: scopedOrgId,
      direction: (String(params[1] ?? "OUTBOUND").toUpperCase() === "INBOUND"
        ? "INBOUND"
        : "OUTBOUND") as "INBOUND" | "OUTBOUND",
      party_role: String(params[2] ?? "WAREHOUSE").toUpperCase() as
        | "WAREHOUSE"
        | "SUPPLIER"
        | "CUSTOMER"
        | "CARRIER"
        | "DRIVER",
      counterparty_name: String(params[3] ?? "Counterparty"),
      phone_number: params[4] != null ? String(params[4]) : null,
      shipment_id: params[5] != null ? String(params[5]) : null,
      shipment_reference: params[6] != null ? String(params[6]) : null,
      warehouse_code: params[7] != null ? String(params[7]) : null,
      objective: String(params[8] ?? ""),
      trigger_source: String(params[9] ?? "MANUAL").toUpperCase() as
        | "MANUAL"
        | "AGENT_AUTO"
        | "INBOUND_TWILIO"
        | "STUDIO",
      rule_key: params[10] != null ? String(params[10]) : null,
      policy_gate: String(params[11] ?? "AUTO_APPROVED").toUpperCase() as
        | "AUTO_APPROVED"
        | "PENDING_APPROVAL"
        | "APPROVED"
        | "REJECTED",
      policy_reason: params[12] != null ? String(params[12]) : null,
      approval_id: params[13] != null ? String(params[13]) : null,
      status: String(params[14] ?? "QUEUED").toUpperCase() as
        | "QUEUED"
        | "AWAITING_APPROVAL"
        | "DIALING"
        | "IN_PROGRESS"
        | "COMPLETED"
        | "FAILED"
        | "REJECTED",
      transport: (String(params[15] ?? "LIVE_STUDIO").toUpperCase() === "TWILIO_PSTN"
        ? "TWILIO_PSTN"
        : "LIVE_STUDIO") as "TWILIO_PSTN" | "LIVE_STUDIO",
      twilio_call_sid: params[16] != null ? String(params[16]) : null,
      voice_name: String(params[17] ?? "Zephyr"),
      duration_sec: Number(params[18] ?? 0) || 0,
      transcript: parseJsonArr<{ speaker: string; text: string; at: string }>(params[19]),
      outcome: parseJsonObj(params[20]),
      applied_updates: parseJsonArr<string>(params[21]),
      follow_up_agents: parseJsonArr<string>(params[22]),
      created_by: params[23] != null ? String(params[23]) : null,
      decided_by: null,
      created_at: now,
      updated_at: now,
      completed_at: null,
    };
    seed.voiceCalls.unshift(rec);
    if (seed.voiceCalls.length > 300) {
      seed.voiceCalls = seed.voiceCalls.slice(0, 300);
    }
    saveLocalStore(store);
    return ok([rec as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE voice_calls\b/i.test(sql)) {
    const id = String(params[0] ?? "");
    const existing = seed.voiceCalls.find((c) => c.id === id);
    if (!existing) return ok([], 0);
    const patchRaw = params[1];
    let patch: Record<string, unknown> = {};
    if (typeof patchRaw === "string") {
      try {
        patch = JSON.parse(patchRaw) as Record<string, unknown>;
      } catch {
        patch = {};
      }
    } else if (patchRaw && typeof patchRaw === "object") {
      patch = patchRaw as Record<string, unknown>;
    }
    if (typeof patch.status === "string") {
      existing.status = patch.status as typeof existing.status;
    }
    if (typeof patch.policy_gate === "string") {
      existing.policy_gate = patch.policy_gate as typeof existing.policy_gate;
    }
    if (typeof patch.policy_reason === "string" || patch.policy_reason === null) {
      existing.policy_reason = patch.policy_reason as string | null;
    }
    if (typeof patch.approval_id === "string" || patch.approval_id === null) {
      existing.approval_id = patch.approval_id as string | null;
    }
    if (typeof patch.transport === "string") {
      existing.transport = patch.transport as typeof existing.transport;
    }
    if (typeof patch.twilio_call_sid === "string" || patch.twilio_call_sid === null) {
      existing.twilio_call_sid = patch.twilio_call_sid as string | null;
    }
    if (typeof patch.duration_sec === "number" && Number.isFinite(patch.duration_sec)) {
      existing.duration_sec = Math.max(0, Math.round(patch.duration_sec));
    }
    if (Array.isArray(patch.transcript)) {
      existing.transcript = patch.transcript as typeof existing.transcript;
    }
    if (patch.outcome !== undefined) {
      existing.outcome =
        patch.outcome && typeof patch.outcome === "object"
          ? (patch.outcome as Record<string, unknown>)
          : null;
    }
    if (Array.isArray(patch.applied_updates)) {
      existing.applied_updates = patch.applied_updates.map(String);
    }
    if (Array.isArray(patch.follow_up_agents)) {
      existing.follow_up_agents = patch.follow_up_agents.map(String);
    }
    if (typeof patch.decided_by === "string" || patch.decided_by === null) {
      existing.decided_by = patch.decided_by as string | null;
    }
    if (typeof patch.objective === "string") {
      existing.objective = patch.objective;
    }
    if (patch.completed_at) {
      existing.completed_at = new Date(String(patch.completed_at));
    }
    existing.updated_at = new Date();
    saveLocalStore(store);
    return ok([existing as unknown as Record<string, unknown>], 1);
  }

  if (/FROM voice_automation_rules\b/i.test(sql)) {
    const rows = [...seed.voiceRules].sort((a, b) => a.name.localeCompare(b.name));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/INSERT INTO voice_automation_rules\b/i.test(sql)) {
    const ruleKey = String(params[0] ?? "");
    const now = new Date();
    const existingIdx = seed.voiceRules.findIndex((r) => r.rule_key === ruleKey);
    const rec = {
      id: existingIdx >= 0 ? seed.voiceRules[existingIdx].id : `vr-${randomUUID().slice(0, 8)}`,
      org_id: scopedOrgId,
      rule_key: ruleKey,
      name: String(params[1] ?? ""),
      description: String(params[2] ?? ""),
      party_role: String(params[3] ?? "WAREHOUSE").toUpperCase() as
        | "WAREHOUSE"
        | "SUPPLIER"
        | "CUSTOMER"
        | "CARRIER"
        | "DRIVER",
      trigger_event: String(params[4] ?? ""),
      autonomy_mode: (String(params[5] ?? "AUTO_CALL").toUpperCase() === "REQUIRE_APPROVAL"
        ? "REQUIRE_APPROVAL"
        : "AUTO_CALL") as "AUTO_CALL" | "REQUIRE_APPROVAL",
      enabled: params[6] !== false,
      script_focus: String(params[7] ?? ""),
      updated_at: now,
    };
    if (existingIdx >= 0) {
      seed.voiceRules[existingIdx] = rec;
    } else {
      seed.voiceRules.push(rec);
    }
    saveLocalStore(store);
    return ok([rec as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE voice_automation_rules\b/i.test(sql)) {
    const ruleKey = String(params[0] ?? "");
    const found = seed.voiceRules.find((r) => r.rule_key === ruleKey);
    if (!found) return ok([], 0);
    if (typeof params[1] === "boolean") found.enabled = params[1];
    if (typeof params[2] === "string") {
      found.autonomy_mode =
        params[2].toUpperCase() === "REQUIRE_APPROVAL" ? "REQUIRE_APPROVAL" : "AUTO_CALL";
    }
    if (typeof params[3] === "string" && params[3].trim()) {
      found.script_focus = params[3].trim();
    }
    found.updated_at = new Date();
    saveLocalStore(store);
    return ok([found as unknown as Record<string, unknown>], 1);
  }

  if (/FROM twilio_voice_configs\b/i.test(sql)) {
    return seed.twilioVoiceConfig
      ? ok([seed.twilioVoiceConfig as unknown as Record<string, unknown>])
      : ok([]);
  }

  if (/INSERT INTO twilio_voice_configs\b/i.test(sql)) {
    const rec = {
      org_id: scopedOrgId,
      account_sid: params[0] != null ? String(params[0]) : null,
      auth_token_sealed: params[1] != null ? String(params[1]) : null,
      from_number: params[2] != null ? String(params[2]) : null,
      default_voice: String(params[3] ?? "Zephyr"),
      enabled: Boolean(params[4]),
      updated_at: new Date(),
    };
    seed.twilioVoiceConfig = rec;
    saveLocalStore(store);
    return ok([rec as unknown as Record<string, unknown>], 1);
  }

  if (/DELETE FROM twilio_voice_configs\b/i.test(sql)) {
    seed.twilioVoiceConfig = null;
    saveLocalStore(store);
    return ok([], 1);
  }

  if (/UPDATE approvals SET state = \$1, decided_by = \$2, decided_at = now\(\) WHERE id = \$3/i.test(sql)) {
    const nextState = String(params[0] ?? "APPROVED") as "APPROVED" | "REJECTED";
    const decidedBy = String(params[1] ?? "operator");
    const appId = String(params[2] ?? "");
    const app = seed.approvals.find((a) => a.id === appId && a.state === "PENDING");
    if (!app) return ok([], 0);
    app.state = nextState;
    app.decided_by = decidedBy;
    app.decided_at = new Date();
    saveLocalStore(store);
    return ok([{ id: app.id, state: app.state }], 1);
  }

  // Tenant-scoped workspace business configuration & feature entitlements
  if (/FROM workspace_configurations\b/i.test(sql)) {
    const rec = store.configsByOrg[scopedOrgId];
    return rec ? ok([rec]) : ok([]);
  }

  if (/INSERT INTO workspace_configurations/i.test(sql)) {
    const parseJson = (v: unknown, fallback: unknown) => {
      if (typeof v === "string") {
        try {
          return JSON.parse(v);
        } catch {
          return fallback;
        }
      }
      return v ?? fallback;
    };
    const row = {
      org_id: scopedOrgId,
      profile: parseJson(params[0], {}),
      classification: parseJson(params[1], {}),
      approved_config: parseJson(params[2], {}),
      entitlements: parseJson(params[3], {}),
      growth_history: parseJson(params[4], []),
      approved_by: params[5] != null ? String(params[5]) : null,
      approved_at: params[6] != null ? new Date(String(params[6])) : null,
      updated_at: new Date(),
    };
    store.configsByOrg[scopedOrgId] = row;
    saveLocalStore(store);
    return ok([row], 1);
  }

  // Tenant-scoped distributed rate limits (sliding/fixed window counter)
  if (/INSERT INTO tenant_rate_limits/i.test(sql)) {
    const bucket = String(params[0] ?? "");
    const windowStartMs = Number(params[1] ?? 0);
    const expiresAtMs = new Date(String(params[2] ?? new Date().toISOString())).getTime();
    const now = Date.now();
    // Prune expired buckets opportunistically
    if (store.rateLimits.length > 500) {
      store.rateLimits = store.rateLimits.filter((r) => r.expires_at_ms > now);
    }
    let existing = store.rateLimits.find(
      (r) =>
        r.org_id === scopedOrgId &&
        r.bucket === bucket &&
        r.window_start_ms === windowStartMs,
    );
    if (existing) {
      existing.hit_count += 1;
      existing.expires_at_ms = Math.max(existing.expires_at_ms, expiresAtMs);
    } else {
      existing = {
        org_id: scopedOrgId,
        bucket,
        window_start_ms: windowStartMs,
        hit_count: 1,
        expires_at_ms: expiresAtMs,
      };
      store.rateLimits.push(existing);
    }
    saveLocalStore(store);
    return ok([{ hit_count: existing.hit_count }], 1);
  }

  if (/DELETE FROM tenant_rate_limits/i.test(sql)) {
    const now = Date.now();
    store.rateLimits = store.rateLimits.filter((r) => r.expires_at_ms > now);
    saveLocalStore(store);
    return ok([], 0);
  }

  // Observed workspace operational metrics for Business Growth Reassessment
  if (/\/\*\s*workspace_observed_metrics\s*\*\//i.test(sql)) {
    const activeUsers = store.users.filter(
      (u) => u.org_id === scopedOrgId && u.active !== false,
    ).length;
    return ok([
      {
        active_users: String(activeUsers),
        vehicles: String(seed.conveyances.filter((v) => v.active !== false).length),
        warehouses: String(seed.warehouses.filter((w) => w.active !== false).length),
        customers: String(seed.customers.filter((c) => c.active !== false).length),
        carriers: String(seed.carriers.filter((c) => c.active !== false).length),
        shipments: String(seed.shipments.length),
        orders: String(seed.orders.length),
      },
    ]);
  }

  // Server-side paginated Shipments query
  if (/\/\*\s*paginated_shipments\s*\*\//i.test(sql)) {
    const stateFilter = params[0] ? String(params[0]).trim() : "";
    const qFilter = params[1] ? String(params[1]).trim().toLowerCase() : "";
    const limit = Math.max(1, Math.min(Number(params[2] ?? 25), 100));
    const offset = Math.max(0, Number(params[3] ?? 0));
    const matched = seed.shipments
      .filter((s) => {
        if (stateFilter && s.state !== stateFilter) return false;
        if (!qFilter) return true;
        const originCity = String((s.origin as Record<string, unknown> | null)?.city ?? "");
        const destCity = String((s.destination as Record<string, unknown> | null)?.city ?? "");
        const cargoDesc = String((s.cargo as Record<string, unknown> | null)?.description ?? "");
        const hay = `${s.reference} ${s.customer_ref ?? ""} ${originCity} ${destCity} ${cargoDesc}`.toLowerCase();
        return hay.includes(qFilter);
      })
      .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime());
    const total = matched.length;
    const slice = matched.slice(offset, offset + limit).map((row) => ({
      ...row,
      total_count: String(total),
    }));
    return ok(slice as unknown as Record<string, unknown>[]);
  }

  if (/\/\*\s*paginated_shipments_count\s*\*\//i.test(sql)) {
    const stateFilter = params[0] ? String(params[0]).trim() : "";
    const qFilter = params[1] ? String(params[1]).trim().toLowerCase() : "";
    const total = seed.shipments.filter((s) => {
      if (stateFilter && s.state !== stateFilter) return false;
      if (!qFilter) return true;
      const originCity = String((s.origin as Record<string, unknown> | null)?.city ?? "");
      const destCity = String((s.destination as Record<string, unknown> | null)?.city ?? "");
      const cargoDesc = String((s.cargo as Record<string, unknown> | null)?.description ?? "");
      const hay = `${s.reference} ${s.customer_ref ?? ""} ${originCity} ${destCity} ${cargoDesc}`.toLowerCase();
      return hay.includes(qFilter);
    }).length;
    return ok([{ total: String(total) }]);
  }

  // Server-side paginated Orders query
  if (/\/\*\s*paginated_orders\s*\*\//i.test(sql)) {
    const sourceFilter = params[0] ? String(params[0]).trim().toUpperCase() : "";
    const qFilter = params[1] ? String(params[1]).trim().toLowerCase() : "";
    const limit = Math.max(1, Math.min(Number(params[2] ?? 25), 100));
    const offset = Math.max(0, Number(params[3] ?? 0));
    const matched = seed.orders
      .filter((o) => {
        if (sourceFilter && String(o.source ?? "").toUpperCase() !== sourceFilter) return false;
        if (!qFilter) return true;
        const hay = `${o.reference} ${o.customer ?? ""} ${o.source ?? ""} ${o.state ?? ""}`.toLowerCase();
        return hay.includes(qFilter);
      })
      .sort((a, b) => b.ordered_at.getTime() - a.ordered_at.getTime());
    const total = matched.length;
    const slice = matched.slice(offset, offset + limit).map((row) => ({
      ...row,
      total_count: String(total),
    }));
    return ok(slice as unknown as Record<string, unknown>[]);
  }

  if (/\/\*\s*paginated_orders_count\s*\*\//i.test(sql)) {
    const sourceFilter = params[0] ? String(params[0]).trim().toUpperCase() : "";
    const qFilter = params[1] ? String(params[1]).trim().toLowerCase() : "";
    const total = seed.orders.filter((o) => {
      if (sourceFilter && String(o.source ?? "").toUpperCase() !== sourceFilter) return false;
      if (!qFilter) return true;
      const hay = `${o.reference} ${o.customer ?? ""} ${o.source ?? ""} ${o.state ?? ""}`.toLowerCase();
      return hay.includes(qFilter);
    }).length;
    return ok([{ total: String(total) }]);
  }

  // Server-side paginated Customers query
  if (/\/\*\s*paginated_customers\s*\*\//i.test(sql)) {
    const qFilter = params[0] ? String(params[0]).trim().toLowerCase() : "";
    const limit = Math.max(1, Math.min(Number(params[1] ?? 25), 100));
    const offset = Math.max(0, Number(params[2] ?? 0));
    const now = Date.now();
    const enriched = seed.customers
      .filter((c) => {
        if (!qFilter) return true;
        const hay = `${c.code} ${c.name} ${c.payment_terms ?? ""}`.toLowerCase();
        return hay.includes(qFilter);
      })
      .map((c) => {
        const ships = seed.shipments.filter((s) => s.customer_id === c.id);
        const last = ships.reduce<Date | null>(
          (max, s) => (!max || s.created_at > max ? s.created_at : max),
          null,
        );
        return {
          ...c,
          total: String(ships.length),
          open: String(ships.filter((s) => !INACTIVE_STATES.has(s.state)).length),
          late: String(
            ships.filter(
              (s) =>
                s.deadline &&
                s.deadline.getTime() < now &&
                !TERMINAL_OR_DELIVERED.has(s.state),
            ).length,
          ),
          last_shipment_at: last,
        };
      })
      .sort((a, b) => {
        if (a.active !== b.active) return a.active ? -1 : 1;
        const diff = Number(b.total) - Number(a.total);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name);
      });
    const total = enriched.length;
    const slice = enriched.slice(offset, offset + limit).map((row) => ({
      ...row,
      total_count: String(total),
    }));
    return ok(slice as unknown as Record<string, unknown>[]);
  }

  if (/\/\*\s*paginated_customers_count\s*\*\//i.test(sql)) {
    const qFilter = params[0] ? String(params[0]).trim().toLowerCase() : "";
    const total = seed.customers.filter((c) => {
      if (!qFilter) return true;
      const hay = `${c.code} ${c.name} ${c.payment_terms ?? ""}`.toLowerCase();
      return hay.includes(qFilter);
    }).length;
    return ok([{ total: String(total) }]);
  }

  // ---------------- Operational Control Tower Queries ----------------

  // 1. Audit log insert
  if (/INSERT INTO audit_logs/i.test(sql)) {
    seed.auditLogs.unshift({
      id: `aud-${Date.now()}`,
      actor: String(params[0] ?? "system"),
      actor_type: String(params[1] ?? "USER"),
      action: String(params[2] ?? "ACTION"),
      entity_type: params[3] != null ? String(params[3]) : null,
      created_at: new Date(),
    });
    saveLocalStore(store);
    return ok([], 1);
  }

  // 2. Audit logs select
  if (/FROM audit_logs/i.test(sql)) {
    const limit = Number(params[0] ?? 50);
    return ok(
      [...seed.auditLogs]
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, limit) as unknown as Record<string, unknown>[],
    );
  }

  // 3. Shipment counts by state
  if (/SELECT state, count\(\*\)::text AS n FROM shipments GROUP BY state/i.test(sql)) {
    const map = new Map<string, number>();
    for (const s of seed.shipments) {
      map.set(s.state, (map.get(s.state) ?? 0) + 1);
    }
    return ok(
      Array.from(map.entries()).map(([state, n]) => ({ state, n: String(n) })),
    );
  }

  // 4. Overview stats
  if (/AS waiting_on_customer[\s\S]*FROM shipments/i.test(sql)) {
    const cutoff = Date.now() + 24 * 3_600_000;
    let active = 0;
    let waiting = 0;
    let approval = 0;
    let exc = 0;
    let atRisk = 0;
    for (const s of seed.shipments) {
      const isActive = !INACTIVE_STATES.has(s.state);
      if (isActive) active += 1;
      if (s.state === "NEEDS_INFO") waiting += 1;
      if (s.state === "AWAITING_APPROVAL") approval += 1;
      if (s.state === "EXCEPTION") exc += 1;
      if (isActive && s.deadline && s.deadline.getTime() < cutoff) atRisk += 1;
    }
    return ok([
      {
        active: String(active),
        waiting_on_customer: String(waiting),
        awaiting_approval: String(approval),
        in_exception: String(exc),
        deadline_at_risk: String(atRisk),
      },
    ]);
  }

  // 5. SSE stream: max(id) and poll e.id > $1
  if (/SELECT max\(id\)::text AS id FROM shipment_events/i.test(sql)) {
    const maxId = seed.events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0);
    return ok([{ id: String(maxId) }]);
  }

  if (/FROM shipment_events e[\s\S]*e\.id > \$1/i.test(sql)) {
    const cursor = Number(params[0] ?? 0);
    const limit = Number(params[1] ?? 50);
    const rows = seed.events
      .filter((e) => (Number(e.id) || 0) > cursor)
      .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0))
      .slice(0, limit)
      .map((e) => ({
        id: e.id,
        type: e.type,
        actor: e.actor,
        to_state: e.to_state,
        created_at: e.created_at,
        reference: shipById(e.shipment_id)?.reference ?? null,
      }));
    return ok(rows);
  }

  // 5b. Reference / customer_ref lookup (used by autonomous agent intake)
  if (/FROM shipments[\s\S]*upper\(reference\)\s*=\s*\$1\s+OR\s+upper\(customer_ref\)\s*=\s*\$1/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const s = seed.shipments.find(
      (x) =>
        x.reference.toUpperCase() === ref ||
        (x.customer_ref && x.customer_ref.toUpperCase() === ref),
    );
    return s ? ok([{ id: s.id, reference: s.reference }], 1) : ok([]);
  }

  // 6. Track lookup (returns reference, state, open_exceptions)
  if (/open_exceptions[\s\S]*FROM shipments s WHERE upper\(s\.reference\)/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const s = seed.shipments.find((x) => x.reference.toUpperCase() === ref);
    if (!s) return ok([]);
    const openExc = seed.exceptions.filter(
      (e) => e.shipment_id === s.id && e.state !== "RESOLVED",
    ).length;
    return ok([{ ...s, open_exceptions: String(openExc) }]);
  }

  // 7. Assistant / Track / Approval / Omnichannel shipment lookup
  if (/SELECT\s+[\s\S]+?\s+FROM\s+shipments\s+WHERE\s+upper\(reference\)\s*=\s*(?:upper\(\$1\)|\$1)/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const s = seed.shipments.find(
      (x) =>
        x.reference.toUpperCase() === ref ||
        (x.customer_ref && x.customer_ref.toUpperCase() === ref),
    );
    return s ? ok([s as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/SELECT\s+[\s\S]+?\s+FROM\s+shipments\s+WHERE\s+id\s*=\s*\$1/i.test(sql)) {
    const s = shipById(String(params[0] ?? ""));
    return s ? ok([s as unknown as Record<string, unknown>], 1) : ok([]);
  }

  // 8. Assistant thread select / insert / delete
  if (/FROM assistant_messages m/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const userId = String(params[1] ?? "");
    const s = seed.shipments.find((x) => x.reference.toUpperCase() === ref);
    if (!s) return ok([]);
    const rows = seed.assistantMessages
      .filter((m) => m.shipment_id === s.id && m.user_id === userId)
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .slice(0, 60)
      .map((m) => ({
        id: m.id,
        role: m.role,
        body: m.body,
        state: m.state,
        confidence: m.confidence,
        next_step: m.next_step,
        created_at: m.created_at,
      }));
    return ok(rows);
  }

  if (/INSERT INTO assistant_messages[\s\S]*'user'/i.test(sql)) {
    const msgId = `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    seed.assistantMessages.push({
      id: msgId,
      shipment_id: String(params[0] ?? ""),
      user_id: String(params[1] ?? ""),
      role: "user",
      body: String(params[2] ?? ""),
      state: "DONE",
      confidence: null,
      next_step: null,
      created_at: new Date(),
    });
    saveLocalStore(store);
    return ok([{ id: msgId }], 1);
  }

  if (/INSERT INTO assistant_messages[\s\S]*'PENDING'/i.test(sql)) {
    const msgId = `ast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    seed.assistantMessages.push({
      id: msgId,
      shipment_id: String(params[0] ?? ""),
      user_id: String(params[1] ?? ""),
      role: "assistant",
      body: null,
      state: "PENDING",
      confidence: null,
      next_step: null,
      created_at: new Date(Date.now() + 5),
    });
    saveLocalStore(store);
    return ok([{ id: msgId }], 1);
  }

  if (/UPDATE assistant_messages/i.test(sql)) {
    const msgId = String(params[4] ?? "");
    const msg = seed.assistantMessages.find((m) => m.id === msgId);
    if (msg) {
      msg.body = params[0] != null ? String(params[0]) : null;
      msg.state = (String(params[1] ?? "DONE") as "PENDING" | "DONE" | "FAILED");
      msg.confidence = params[2] != null ? String(params[2]) : null;
      msg.next_step = params[3] != null ? String(params[3]) : null;
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/DELETE FROM assistant_messages/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const userId = String(params[1] ?? "");
    const s = seed.shipments.find((x) => x.reference.toUpperCase() === ref);
    if (!s) return ok([], 0);
    const before = seed.assistantMessages.length;
    seed.assistantMessages = seed.assistantMessages.filter(
      (m) => !(m.shipment_id === s.id && m.user_id === userId),
    );
    saveLocalStore(store);
    return ok([], before - seed.assistantMessages.length);
  }

  // 9. Get single shipment detail (by id or case-insensitive reference)
  if (/FROM shipments\s+WHERE id = \$1/i.test(sql)) {
    const s = shipById(String(params[0] ?? ""));
    return s ? ok([s as unknown as Record<string, unknown>]) : ok([]);
  }

  if (/FROM shipments\s+WHERE reference = \$1/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const s = seed.shipments.find((x) => x.reference.toUpperCase() === ref);
    return s ? ok([s as unknown as Record<string, unknown>]) : ok([]);
  }

  // 10. Customer shipments
  if (/FROM shipments[\s\S]*WHERE customer_id = \$1/i.test(sql)) {
    const custId = String(params[0] ?? "");
    const limit = Number(params[1] ?? 40);
    const now = Date.now();
    const rows = seed.shipments
      .filter((s) => s.customer_id === custId)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit)
      .map((s) => ({
        reference: s.reference,
        state: s.state,
        origin: s.origin,
        destination: s.destination,
        deadline: s.deadline,
        created_at: s.created_at,
        overdue:
          Boolean(s.deadline) &&
          s.deadline.getTime() < now &&
          !TERMINAL_OR_DELIVERED.has(s.state),
      }));
    return ok(rows);
  }

  // 11. List shipments (with optional state)
  if (/FROM shipments(?:\s+WHERE state = \$1)?\s+ORDER BY updated_at DESC/i.test(sql)) {
    const stateFilter = params[0] ? String(params[0]) : null;
    const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
    const limit = limitMatch ? Number(limitMatch[1]) : 100;
    const rows = seed.shipments
      .filter((s) => (!stateFilter ? true : s.state === stateFilter))
      .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime())
      .slice(0, limit);
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  // 12. Shipment events
  if (/^\s*SELECT\b[\s\S]*FROM shipment_events WHERE shipment_id = \$1/i.test(sql)) {
    const sid = String(params[0] ?? "");
    return ok(
      seed.events
        .filter((e) => e.shipment_id === sid)
        .sort((a, b) => a.seq - b.seq) as unknown as Record<string, unknown>[],
    );
  }

  // 13. Shipment legs + legStats
  if (/FROM shipment_legs WHERE shipment_id = \$1/i.test(sql)) {
    const sid = String(params[0] ?? "");
    return ok(
      seed.legs
        .filter((l) => l.shipment_id === sid)
        .sort((a, b) => a.sequence - b.sequence) as unknown as Record<
        string,
        unknown
      >[],
    );
  }

  if (/FROM shipment_legs GROUP BY mode/i.test(sql)) {
    const byMode = new Map<string, { legs: number; km: number; co2: number }>();
    for (const l of seed.legs) {
      const cur = byMode.get(l.mode) ?? { legs: 0, km: 0, co2: 0 };
      cur.legs += 1;
      cur.km += Number(l.distance_km) || 0;
      cur.co2 += Number(l.co2e_kg) || 0;
      byMode.set(l.mode, cur);
    }
    return ok(
      Array.from(byMode.entries())
        .sort((a, b) => b[1].legs - a[1].legs)
        .map(([mode, v]) => ({
          mode,
          legs: String(v.legs),
          total_km: String(Math.round(v.km)),
          total_co2e: v.co2.toFixed(1),
        })),
    );
  }

  if (/FROM shipment_legs\s+ORDER BY sequence/i.test(sql)) {
    return ok(
      [...seed.legs].sort((a, b) => a.sequence - b.sequence) as unknown as Record<
        string,
        unknown
      >[],
    );
  }

  // 14. Quotes
  if (/FROM quotes q\s+LEFT JOIN carriers c/i.test(sql)) {
    return ok([...seed.quotes] as unknown as Record<string, unknown>[]);
  }

  if (/FROM quotes q\s+JOIN carriers c/i.test(sql)) {
    const sid = String(params[0] ?? "");
    const matching = seed.quotes.filter((q) => q.shipment_id === sid);
    const maxRound = matching.reduce((m, q) => Math.max(m, q.round), 0);
    return ok(
      matching
        .filter((q) => q.round === maxRound)
        .sort((a, b) => Number(b.score) - Number(a.score)) as unknown as Record<
        string,
        unknown
      >[],
    );
  }

  // 15. Approvals (pendingCount, openApprovals, decideApproval UPDATEs)
  if (/SELECT count\(\*\)::text AS n FROM approvals WHERE state = 'PENDING'/i.test(sql)) {
    const n = seed.approvals.filter(
      (a) => a.state === "PENDING" && a.expires_at.getTime() > Date.now(),
    ).length;
    return ok([{ n: String(n) }]);
  }

  if (/FROM approvals ap[\s\S]*WHERE ap\.state = 'PENDING'/i.test(sql)) {
    const rows = seed.approvals
      .filter((a) => a.state === "PENDING")
      .sort((a, b) => a.requested_at.getTime() - b.requested_at.getTime())
      .map((a) => ({
        ...a,
        reference: shipById(a.shipment_id)?.reference ?? null,
      }));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/UPDATE approvals[\s\S]*WHERE token = \$3 AND state = 'PENDING'/i.test(sql)) {
    const nextState = String(params[0] ?? "APPROVED") as "APPROVED" | "REJECTED";
    const decidedBy = String(params[1] ?? "operator");
    const token = String(params[2] ?? "");
    const app = seed.approvals.find(
      (a) =>
        a.token === token &&
        a.state === "PENDING" &&
        a.expires_at.getTime() > Date.now(),
    );
    if (!app) return ok([], 0);
    app.state = nextState;
    app.decided_by = decidedBy;
    app.decided_at = new Date();
    const s = shipById(app.shipment_id);
    if (s) {
      const from = s.state;
      s.state = nextState === "APPROVED" ? "BOOKED" : "PLANNED";
      s.version += 1;
      s.updated_at = new Date();
      const maxId = seed.events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 100);
      const maxSeq = seed.events
        .filter((e) => e.shipment_id === s.id)
        .reduce((m, e) => Math.max(m, e.seq), 0);
      seed.events.push({
        id: String(maxId + 1),
        shipment_id: s.id,
        seq: maxSeq + 1,
        type: nextState === "APPROVED" ? "approval.granted" : "approval.refused",
        from_state: from,
        to_state: s.state,
        payload: { rationale: `${nextState} by ${decidedBy}` },
        actor: decidedBy,
        created_at: new Date(),
      });
    }
    saveLocalStore(store);
    return ok(
      [
        {
          id: app.id,
          shipment_id: app.shipment_id,
          proposed_action_id: app.proposed_action_id,
        },
      ],
      1,
    );
  }

  if (/UPDATE proposed_actions SET state = \$1/i.test(sql)) {
    const nextState = String(params[0] ?? "APPROVED");
    const paId = String(params[1] ?? "");
    const pa = seed.proposedActions.find(
      (p) => p.id === paId && p.state === "PROPOSED",
    );
    if (pa) {
      pa.state = nextState;
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/SELECT params FROM proposed_actions WHERE id = \$1/i.test(sql)) {
    const paId = String(params[0] ?? "");
    const pa = seed.proposedActions.find((p) => p.id === paId);
    return ok(pa ? [{ params: pa.params }] : []);
  }

  // 16. Work items (stats, deadWork, pending list, support.%, channel pending, inserts)
  if (/SELECT state, count\(\*\)::text AS n FROM work_items GROUP BY state/i.test(sql)) {
    const map = new Map<string, number>();
    for (const w of seed.workItems) {
      map.set(w.state, (map.get(w.state) ?? 0) + 1);
    }
    return ok(
      Array.from(map.entries()).map(([state, n]) => ({ state, n: String(n) })),
    );
  }

  if (/FROM work_items w[\s\S]*WHERE w\.state = 'DEAD'/i.test(sql)) {
    const rows = seed.workItems
      .filter((w) => w.state === "DEAD")
      .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime())
      .slice(0, 25)
      .map((w) => ({
        id: w.id,
        kind: w.kind,
        attempts: w.attempts,
        last_error: w.last_error,
        reference: shipById(w.shipment_id)?.reference ?? null,
      }));
    return ok(rows);
  }

  if (/FROM work_items w[\s\S]*WHERE w\.state IN \('PENDING','RUNNING'\)/i.test(sql)) {
    const rows = seed.workItems
      .filter((w) => w.state === "PENDING" || w.state === "RUNNING")
      .sort((a, b) => a.run_after.getTime() - b.run_after.getTime())
      .slice(0, 50)
      .map((w) => ({
        id: w.id,
        kind: w.kind,
        state: w.state,
        attempts: w.attempts,
        run_after: w.run_after,
        reference: shipById(w.shipment_id)?.reference ?? null,
      }));
    return ok(rows);
  }

  if (/FROM work_items w[\s\S]*WHERE w\.kind LIKE 'support\.%'/i.test(sql)) {
    const rows = seed.workItems
      .filter((w) => w.kind.startsWith("support."))
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 25)
      .map((w) => ({
        kind: w.kind,
        state: w.state,
        created_at: w.created_at,
        last_error: w.last_error,
        reference: shipById(w.shipment_id)?.reference ?? null,
      }));
    return ok(rows);
  }

  if (/FROM work_items[\s\S]*kind = 'channels\.configure'/i.test(sql)) {
    const n = seed.workItems.filter(
      (w) =>
        w.kind === "channels.configure" &&
        (w.state === "PENDING" || w.state === "RUNNING"),
    ).length;
    return ok([{ n: String(n) }]);
  }

  if (/INSERT INTO work_items/i.test(sql)) {
    const now = new Date();
    // Handle channel configuration mutations directly in local store mode
    if (/channels\.configure/i.test(sql)) {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(String(params[0] ?? "{}"));
      } catch {
        payload = {};
      }
      const channelName = String(payload.channel ?? "");
      const act = String(payload.action ?? "");
      const ch = seed.channels.find((c) => c.channel === channelName);
      if (ch) {
        if (act === "save") {
          const fields = (payload.fields as Record<string, unknown>) ?? {};
          ch.state = "VERIFIED";
          ch.enabled = true;
          ch.has_credentials = true;
          ch.verified_at = now;
          ch.last_error = null;
          ch.config = { ...ch.config, ...fields };
        } else if (act === "enable") {
          ch.enabled = true;
        } else if (act === "disable") {
          ch.enabled = false;
        } else if (act === "disconnect") {
          ch.state = "UNCONFIGURED";
          ch.enabled = false;
          ch.has_credentials = false;
          ch.verified_at = null;
          ch.config = {};
        }
      }
      seed.workItems.unshift({
        id: `wi-${Date.now()}`,
        shipment_id: null,
        kind: "channels.configure",
        state: "DONE",
        attempts: 1,
        last_error: null,
        run_after: now,
        created_at: now,
        updated_at: now,
      });
      saveLocalStore(store);
      return ok([], 1);
    }

    // Parse column list & VALUES expressions so queries omitting shipment_id (e.g. (kind, state, payload, ...)) map accurately
    const colMatch = sql.match(/INSERT INTO work_items\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]+?)\)(?:\s*ON CONFLICT|$)/i);
    const cols = colMatch
      ? colMatch[1].split(",").map((c) => c.trim().toLowerCase())
      : [];
    const valsRaw = colMatch
      ? colMatch[2].split(",").map((v) => v.trim())
      : [];

    const readColValue = (colName: string): unknown => {
      const idx = cols.indexOf(colName);
      if (idx === -1) return undefined;
      const expr = valsRaw[idx] ?? "";
      const paramMatch = expr.match(/^\$(\d+)/);
      if (paramMatch) {
        return params[Number(paramMatch[1]) - 1];
      }
      const strMatch = expr.match(/^'([^']*)'/);
      if (strMatch) return strMatch[1];
      return undefined;
    };

    const parsedShipmentId = readColValue("shipment_id");
    const parsedKind = readColValue("kind");
    const parsedState = readColValue("state");

    // If caller already executed inline (e.g. server-side Gemini agent) and inserted DONE, record only the work item
    if (
      String(parsedState ?? "").toUpperCase() === "DONE" ||
      /VALUES\s*\([^)]*'DONE'/i.test(sql) ||
      /,\s*'DONE'\s*,/i.test(sql)
    ) {
      const shipmentId =
        cols.length > 0
          ? parsedShipmentId != null
            ? String(parsedShipmentId)
            : null
          : params[0] != null
            ? String(params[0])
            : null;
      const kindMatch = sql.match(/'([a-z0-9_]+\.[a-z0-9_]+)'/i);
      const kind =
        typeof parsedKind === "string" && parsedKind.trim()
          ? parsedKind.trim()
          : kindMatch
            ? kindMatch[1]
            : String(params[1] ?? "agent.run");
      seed.workItems.unshift({
        id: `wi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shipment_id: shipmentId,
        kind,
        state: "DONE",
        attempts: 1,
        last_error: null,
        run_after: now,
        created_at: now,
        updated_at: now,
      });
      saveLocalStore(store);
      return ok([], 1);
    }

    // Handle planning.optimize_fleet job in local fallback mode
    if (/planning\.optimize_fleet/i.test(sql)) {
      seed.workItems.unshift({
        id: `wi-${Date.now()}`,
        shipment_id: null,
        kind: "planning.optimize_fleet",
        state: "PENDING",
        attempts: 0,
        last_error: null,
        run_after: now,
        created_at: now,
        updated_at: now,
      });
      saveLocalStore(store);
      return ok([], 1);
    }

    // Queue shipment.assist / support.reply as real pending work items when Gemini is unconfigured
    if (/shipment\.assist/i.test(sql)) {
      const shipmentId = params[0] != null ? String(params[0]) : null;
      seed.workItems.unshift({
        id: `wi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shipment_id: shipmentId,
        kind: "shipment.assist",
        state: "PENDING",
        attempts: 0,
        last_error: null,
        run_after: now,
        created_at: now,
        updated_at: now,
      });
      saveLocalStore(store);
      return ok([], 1);
    }

    if (/support\.reply/i.test(sql)) {
      const shipmentId = params[0] != null ? String(params[0]) : null;
      seed.workItems.unshift({
        id: `wi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        shipment_id: shipmentId,
        kind: "support.reply",
        state: "PENDING",
        attempts: 0,
        last_error: null,
        run_after: now,
        created_at: now,
        updated_at: now,
      });
      saveLocalStore(store);
      return ok([], 1);
    }

    // Generic or explicit work item (e.g. autonomous.*, support.*, agent.*)
    const shipmentId =
      cols.length > 0
        ? parsedShipmentId != null
          ? String(parsedShipmentId)
          : null
        : params[0] != null
          ? String(params[0])
          : null;
    const literalKindMatch = sql.match(/'([a-z0-9_]+\.[a-z0-9_]+)'/i);
    const kind =
      typeof parsedKind === "string" && parsedKind.trim()
        ? parsedKind.trim()
        : literalKindMatch
          ? literalKindMatch[1]
          : String(params[1] ?? "work.step");
    const isDone =
      String(parsedState ?? "").toUpperCase() === "DONE" ||
      /,\s*'DONE'\s*,/i.test(sql) ||
      /\(\s*[^,]+,\s*[^,]+,\s*'DONE'/i.test(sql);
    seed.workItems.unshift({
      id: `wi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      shipment_id: shipmentId,
      kind,
      state: isDone ? "DONE" : "PENDING",
      attempts: isDone ? 1 : 0,
      last_error: null,
      run_after: now,
      created_at: now,
      updated_at: now,
    });
    saveLocalStore(store);
    return ok([], 1);
  }

  // Autonomous intake domain mutations (orders, shipments, shipment_events, exceptions)
  if (/INSERT INTO orders\s*\(/i.test(sql)) {
    const id = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const reference = String(params[0] ?? `PO-${Date.now()}`);
    const state = String(params[1] ?? "VALIDATED");
    const source = String(params[2] ?? "PORTAL");
    const currency = String(params[3] ?? "NGN");
    const parsedReq = params[4] ? new Date(String(params[4])) : null;
    const requiredBy =
      parsedReq && !Number.isNaN(parsedReq.getTime())
        ? parsedReq
        : new Date(Date.now() + 72 * 3_600_000);
    let rawObj: Record<string, unknown> = {};
    try {
      rawObj = typeof params[5] === "string" ? JSON.parse(params[5]) : ((params[5] as Record<string, unknown>) ?? {});
    } catch {
      rawObj = {};
    }
    const customerName =
      (typeof rawObj.customerName === "string" && rawObj.customerName.trim()) ||
      (typeof rawObj.customer === "string" && rawObj.customer.trim()) ||
      "Direct Customer";
    seed.orders.unshift({
      id,
      reference,
      state,
      source,
      currency,
      ordered_at: new Date(),
      required_by: requiredBy,
      customer: customerName,
      items: String(rawObj.itemsCount ?? 1),
    });
    saveLocalStore(store);
    return ok([{ id, reference }], 1);
  }

  if (/INSERT INTO shipments\s*\(/i.test(sql)) {
    const id = `shp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const reference = String(params[0] ?? `LG-${Math.floor(10000 + Math.random() * 89999)}`);
    const state = String(params[1] ?? "ALLOCATED");
    const customerRef = params[2] != null ? String(params[2]) : reference;
    const parseJson = (val: unknown): Record<string, unknown> => {
      if (val && typeof val === "object") return val as Record<string, unknown>;
      if (typeof val === "string") {
        try {
          return JSON.parse(val) as Record<string, unknown>;
        } catch {
          return {};
        }
      }
      return {};
    };
    const origin = parseJson(params[3]);
    const destination = parseJson(params[4]);
    const cargo = parseJson(params[5]);
    const parsedDeadline = params[6] ? new Date(String(params[6])) : null;
    const deadline =
      parsedDeadline && !Number.isNaN(parsedDeadline.getTime())
        ? parsedDeadline
        : new Date(Date.now() + 72 * 3_600_000);
    const plan = parseJson(params[7]);
    const createdVia = String(params[8] ?? "MANUAL");
    const now = new Date();
    seed.shipments.unshift({
      id,
      reference,
      state,
      version: 1,
      customer_id: seed.customers[0]?.id ?? null,
      customer_ref: customerRef,
      origin,
      destination,
      cargo,
      deadline,
      allocation:
        state === "DRAFT" || state === "VALIDATED" || state === "NEEDS_INFO"
          ? null
          : seed.warehouses[0]
            ? { warehouse: seed.warehouses[0].code, status: "ALLOCATED" }
            : null,
      plan,
      booking: null,
      created_via: createdVia,
      created_at: now,
      updated_at: now,
    });
    saveLocalStore(store);
    return ok([{ id, reference }], 1);
  }

  if (/INSERT INTO shipment_events\s*\(/i.test(sql)) {
    const shipmentId = String(params[0] ?? "");
    const type = String(params[1] ?? "shipment.updated");
    const fromState = params[2] != null ? String(params[2]) : null;
    const toState = params[3] != null ? String(params[3]) : null;
    let payload: Record<string, unknown> = {};
    try {
      payload =
        typeof params[4] === "string"
          ? JSON.parse(params[4])
          : ((params[4] as Record<string, unknown>) ?? {});
    } catch {
      payload = {};
    }
    const actor = String(params[5] ?? "agent:orchestrator");
    const maxId = seed.events.reduce((m, e) => Math.max(m, Number(e.id) || 0), 100);
    const maxSeq = seed.events
      .filter((e) => e.shipment_id === shipmentId)
      .reduce((m, e) => Math.max(m, e.seq), 0);
    seed.events.push({
      id: String(maxId + 1),
      shipment_id: shipmentId,
      seq: maxSeq + 1,
      type,
      from_state: fromState,
      to_state: toState,
      payload,
      actor,
      created_at: new Date(),
    });
    saveLocalStore(store);
    return ok([], 1);
  }

  if (/INSERT INTO exceptions\s*\(/i.test(sql)) {
    const id = `exc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const shipmentId = String(params[0] ?? seed.shipments[0]?.id ?? "");
    const kind = String(params[1] ?? "CUSTOMER_REPORTED");
    const rawSev = String(params[2] ?? "HIGH").toUpperCase();
    const severity = (["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(rawSev)
      ? rawSev
      : "HIGH") as "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
    const detectedBy = String(params[3] ?? "autonomous_intake");
    const hasSummaryCol = /INSERT INTO exceptions\s*\([^)]*\bsummary\b/i.test(sql);
    const rawDetail = hasSummaryCol ? params[5] : params[4];
    let detail: Record<string, unknown> = {};
    try {
      detail =
        typeof rawDetail === "string"
          ? JSON.parse(rawDetail)
          : ((rawDetail as Record<string, unknown>) ?? {});
    } catch {
      detail = {};
    }
    if (hasSummaryCol && typeof params[4] === "string" && !detail.summary) {
      detail.summary = params[4];
    }

    if (/ON\s+CONFLICT\s*\(\s*shipment_id\s*,\s*kind\s*\)/i.test(sql)) {
      const existing = seed.exceptions.find(
        (e) =>
          e.shipment_id === shipmentId &&
          e.kind === kind &&
          e.state !== "RESOLVED",
      );
      if (existing) {
        existing.detail = detail;
        saveLocalStore(store);
        return ok([{ id: existing.id }], 1);
      }
    }

    seed.exceptions.unshift({
      id,
      shipment_id: shipmentId,
      kind,
      severity,
      detected_by: detectedBy,
      state: "OPEN",
      detail,
      created_at: new Date(),
    });
    saveLocalStore(store);
    return ok([{ id }], 1);
  }

  // Insert agent_runs (direct server-side Gemini agent telemetry)
  if (/INSERT INTO agent_runs/i.test(sql)) {
    const id = `ar-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let parsedResponse: { reasoning?: string | null; text?: string } | null = null;
    if (params[8] != null) {
      if (typeof params[8] === "string") {
        try {
          parsedResponse = JSON.parse(params[8]) as { reasoning?: string | null; text?: string };
        } catch {
          parsedResponse = { text: params[8] };
        }
      } else if (typeof params[8] === "object") {
        parsedResponse = params[8] as { reasoning?: string | null; text?: string };
      }
    }
    seed.agentRuns.unshift({
      id,
      shipment_id: params[0] != null ? String(params[0]) : null,
      agent: String(params[1] ?? "orchestrator"),
      job: String(params[2] ?? "Agent task"),
      model: String(params[3] ?? "gemini-4-hydrogen"),
      status: String(params[4] ?? "OK"),
      latency_ms: params[5] != null ? Number(params[5]) : 0,
      prompt_tokens: params[6] != null ? Number(params[6]) : 0,
      completion_tokens: params[7] != null ? Number(params[7]) : 0,
      response: parsedResponse ?? {},
      created_at: new Date(),
    });
    saveLocalStore(store);
    return ok([{ id }], 1);
  }

  // 17. Agent runs + Model usage + Activity feed
  if (/SELECT count\(\*\)::text AS n FROM agent_runs/i.test(sql)) {
    return ok([{ n: String(seed.agentRuns.length) }]);
  }

  if (/FROM agent_runs a/i.test(sql)) {
    const limit = Number(params[0] ?? 50);
    const rows = [...seed.agentRuns]
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit)
      .map((a) => ({
        ...a,
        reference: shipById(a.shipment_id)?.reference ?? null,
      }));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/WITH feed AS/i.test(sql)) {
    const limit = Number(params[0] ?? 120);
    const kinds = Array.isArray(params[1]) ? (params[1] as string[]) : null;
    const items: {
      kind: "MODEL" | "EVENT" | "TOOL" | "GATE";
      at: Date;
      actor: string;
      action: string;
      reason: string | null;
      result: string | null;
      reference: string | null;
      detail: Record<string, unknown> | null;
    }[] = [
      ...seed.agentRuns.map((a) => ({
        kind: "MODEL" as const,
        at: a.created_at,
        actor: a.agent,
        action: a.job,
        reason: a.model,
        result: `${a.status} · ${a.latency_ms}ms`,
        reference: shipById(a.shipment_id)?.reference ?? null,
        detail: {
          tokens_out: a.completion_tokens,
          reasoning: a.response?.reasoning ?? null,
        },
      })),
      ...seed.events.map((e) => ({
        kind: "EVENT" as const,
        at: e.created_at,
        actor: e.actor || "system",
        action: e.type,
        reason: null,
        result: e.to_state ? `${e.from_state ?? "-"} -> ${e.to_state}` : null,
        reference: shipById(e.shipment_id)?.reference ?? null,
        detail: e.payload,
      })),
      ...seed.toolCalls.map((t) => ({
        kind: "TOOL" as const,
        at: t.created_at,
        actor: "tool",
        action: t.tool,
        reason: `tier ${t.tier}`,
        result: t.error ? `${t.state} · ${t.error}` : t.state,
        reference: shipById(t.shipment_id)?.reference ?? null,
        detail: t.request,
      })),
      ...seed.proposedActions.map((p) => {
        const run = p.agent_run_id
          ? seed.agentRuns.find((r) => r.id === p.agent_run_id)
          : undefined;
        return {
          kind: "GATE" as const,
          at: p.created_at,
          actor: run?.agent ?? "agent",
          action: p.action,
          reason: p.policy_reason,
          result: `${p.policy_decision} · ${p.state}`,
          reference: shipById(p.shipment_id)?.reference ?? null,
          detail: p.params,
        };
      }),
    ];

    const filtered = kinds && kinds.length > 0
      ? items.filter((row) => kinds.includes(row.kind))
      : items;
    filtered.sort((a, b) => b.at.getTime() - a.at.getTime());
    return ok(filtered.slice(0, limit) as unknown as Record<string, unknown>[]);
  }

  if (/FROM agent_runs[\s\S]*GROUP BY job, model/i.test(sql)) {
    const cutoff = Date.now() - 24 * 3_600_000;
    const grouped = new Map<
      string,
      {
        job: string;
        model: string;
        calls: number;
        latencySum: number;
        tokensOut: number;
        failures: number;
      }
    >();
    for (const r of seed.agentRuns) {
      if (r.created_at.getTime() < cutoff) continue;
      const key = `${r.job}::${r.model}`;
      const cur = grouped.get(key) ?? {
        job: r.job,
        model: r.model,
        calls: 0,
        latencySum: 0,
        tokensOut: 0,
        failures: 0,
      };
      cur.calls += 1;
      cur.latencySum += r.latency_ms ?? 0;
      cur.tokensOut += r.completion_tokens ?? 0;
      if (r.status !== "OK") cur.failures += 1;
      grouped.set(key, cur);
    }
    return ok(
      Array.from(grouped.values())
        .sort((a, b) => b.calls - a.calls)
        .map((g) => ({
          job: g.job,
          model: g.model,
          calls: String(g.calls),
          avg_latency: String(Math.round(g.latencySum / g.calls)),
          total_out: String(g.tokensOut),
          failures: String(g.failures),
        })),
    );
  }

  // 18. Carriers, Warehouses, Inventory, Locations
  if (/SELECT[\s\S]*FROM carriers\b/i.test(sql)) {
    const rows = /WHERE\s+active\s*=\s*true/i.test(sql)
      ? seed.carriers.filter((c) => c.active !== false)
      : [...seed.carriers];
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM warehouses w/i.test(sql)) {
    return ok([...seed.warehouses] as unknown as Record<string, unknown>[]);
  }

  if (/FROM inventory i\s+JOIN warehouses w ON w\.id = i\.warehouse_id[\s\S]*WHERE w\.active/i.test(sql)) {
    const skuParam = String(params[0] ?? "DEFAULT").toUpperCase();
    const rows = seed.inventory
      .filter((inv) => inv.sku.toUpperCase() === skuParam && inv.available > 0)
      .map((inv) => {
        const wh = seed.warehouses.find((w) => w.code === inv.warehouse);
        return {
          warehouse_id: null,
          warehouse: inv.warehouse,
          city: wh?.city ?? inv.warehouse,
          handles_hazmat: true,
          handles_reefer: true,
          dispatch_lead_hours: 8,
          sku: inv.sku,
          on_hand: inv.on_hand,
          reserved: inv.reserved,
          available: inv.available,
        };
      });
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM inventory i JOIN warehouses w/i.test(sql)) {
    return ok([...seed.inventory] as unknown as Record<string, unknown>[]);
  }

  if (/FROM locations/i.test(sql)) {
    return ok([...seed.locations] as unknown as Record<string, unknown>[]);
  }

  // 19. Customers (single & list)
  if (/FROM customers c[\s\S]*WHERE upper\(c\.code\)/i.test(sql)) {
    const code = String(params[0] ?? "").toUpperCase();
    const c = seed.customers.find((x) => x.code.toUpperCase() === code);
    if (!c) return ok([]);
    const ships = seed.shipments.filter((s) => s.customer_id === c.id);
    const now = Date.now();
    const last = ships.reduce<Date | null>(
      (max, s) => (!max || s.created_at > max ? s.created_at : max),
      null,
    );
    return ok([
      {
        ...c,
        total: String(ships.length),
        open: String(ships.filter((s) => !INACTIVE_STATES.has(s.state)).length),
        late: String(
          ships.filter(
            (s) =>
              s.deadline &&
              s.deadline.getTime() < now &&
              !TERMINAL_OR_DELIVERED.has(s.state),
          ).length,
        ),
        last_shipment_at: last,
      },
    ]);
  }

  if (/FROM customers c/i.test(sql)) {
    const now = Date.now();
    const rows = seed.customers.map((c) => {
      const ships = seed.shipments.filter((s) => s.customer_id === c.id);
      const last = ships.reduce<Date | null>(
        (max, s) => (!max || s.created_at > max ? s.created_at : max),
        null,
      );
      return {
        ...c,
        total: String(ships.length),
        open: String(ships.filter((s) => !INACTIVE_STATES.has(s.state)).length),
        late: String(
          ships.filter(
            (s) =>
              s.deadline &&
              s.deadline.getTime() < now &&
              !TERMINAL_OR_DELIVERED.has(s.state),
          ).length,
        ),
        last_shipment_at: last,
      };
    });
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  // 20. Fleet: Conveyances & Drivers
  if (/SELECT[\s\S]*FROM conveyances\b/i.test(sql)) {
    const rows = /WHERE\s+active\s*=\s*true/i.test(sql)
      ? seed.conveyances.filter((v) => v.active !== false)
      : seed.conveyances;
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM drivers d/i.test(sql)) {
    const nowMs = Date.now();
    const rows = seed.drivers.map((d) => {
      const expMs = d.licence_expiry ? new Date(d.licence_expiry).getTime() : NaN;
      const computedDays = Number.isFinite(expMs)
        ? String(Math.floor((expMs - nowMs) / 86_400_000))
        : d.days_to_expiry;
      return {
        ...d,
        days_to_expiry: computedDays,
        duty_status: d.duty_status ?? (d.assigned_to ? "ON_ROUTE" : "AVAILABLE"),
        hos_drive_remaining_hours: d.hos_drive_remaining_hours ?? 9.5,
        hos_duty_remaining_hours: d.hos_duty_remaining_hours ?? 12.0,
        equipment_type: d.equipment_type ?? "DRY_VAN",
        reefer_capable: Boolean(d.reefer_capable),
      };
    });
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  // 21. Orders, Documents, Customs, Exceptions
  if (/FROM orders o[\s\S]*WHERE o\.customer_id = \$1/i.test(sql)) {
    const custId = String(params[0] ?? "");
    const limit = Number(params[1] ?? 20);
    const cust = seed.customers.find((c) => c.id === custId);
    if (!cust) return ok([]);
    const codeUpper = cust.code.toUpperCase();
    const nameLower = cust.name.toLowerCase();
    const matched = seed.orders
      .filter(
        (o) =>
          o.customer.toLowerCase() === nameLower ||
          o.customer.toUpperCase() === codeUpper,
      )
      .slice(0, limit);
    return ok(matched as unknown as Record<string, unknown>[]);
  }

  if (/FROM orders o/i.test(sql)) {
    return ok([...seed.orders] as unknown as Record<string, unknown>[]);
  }

  if (/INSERT INTO documents/i.test(sql)) {
    const doc = {
      id: randomUUID(),
      shipment_id: String(params[0] ?? ""),
      kind: String(params[1] ?? "OTHER"),
      direction: String(params[2] ?? "INBOUND"),
      filename: String(params[3] ?? "document.pdf"),
      storage_key: params[4] != null ? String(params[4]) : null,
      content_type: params[5] != null ? String(params[5]) : "application/octet-stream",
      byte_size: params[6] != null ? Number(params[6]) : null,
      sha256: params[7] != null ? String(params[7]) : null,
      uploaded_by: params[8] != null ? String(params[8]) : null,
      extraction_model: null,
      extraction_confidence: null,
      verified_at: null,
      created_at: new Date(),
    };
    seed.documents.unshift(doc);
    saveLocalStore(store);
    return ok(
      [
        {
          ...doc,
          reference: shipById(doc.shipment_id)?.reference ?? null,
        } as unknown as Record<string, unknown>,
      ],
      1,
    );
  }

  if (/FROM documents(?:\s+d)?[\s\S]*WHERE\s+(?:d\.)?id\s*=\s*\$1/i.test(sql)) {
    const id = String(params[0] ?? "");
    const doc = seed.documents.find((d) => d.id === id);
    if (!doc) return ok([]);
    return ok([
      {
        ...doc,
        reference: shipById(doc.shipment_id)?.reference ?? null,
      } as unknown as Record<string, unknown>,
    ]);
  }

  if (/FROM documents d/i.test(sql)) {
    return ok(
      seed.documents.map((d) => ({
        ...d,
        reference: shipById(d.shipment_id)?.reference ?? null,
      })) as unknown as Record<string, unknown>[],
    );
  }

  if (/FROM customs_declarations cd/i.test(sql)) {
    return ok(
      seed.customs.map((c) => ({
        ...c,
        reference: shipById(c.shipment_id)?.reference ?? null,
      })) as unknown as Record<string, unknown>[],
    );
  }

  if (/FROM exceptions e/i.test(sql)) {
    const rank: Record<string, number> = {
      CRITICAL: 0,
      HIGH: 1,
      MEDIUM: 2,
      LOW: 3,
    };
    const rows = seed.exceptions
      .filter((e) => e.state !== "RESOLVED")
      .sort(
        (a, b) =>
          (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9) ||
          b.created_at.getTime() - a.created_at.getTime(),
      )
      .map((e) => ({
        ...e,
        reference: shipById(e.shipment_id)?.reference ?? null,
      }));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  // 22. Communications & Channel contacts (including /track, WhatsApp, Telegram, & /support)
  if (/FROM communications m[\s\S]*WHERE upper\(s\.reference\) = \$1/i.test(sql)) {
    const ref = String(params[0] ?? "").trim().toUpperCase();
    const s = seed.shipments.find((x) => x.reference.toUpperCase() === ref);
    if (!s) return ok([]);
    const rows = seed.communications
      .filter(
        (m) =>
          m.shipment_id === s.id &&
          ["WIDGET", "PORTAL", "WHATSAPP", "TELEGRAM"].includes(m.channel),
      )
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM communications(?:\s+m)?[\s\S]*WHERE (?:m\.)?contact_id = \$1/i.test(sql)) {
    const contactId = String(params[0] ?? "");
    const limitMatch = sql.match(/LIMIT\s+(\d+)/i);
    const limit = limitMatch ? Number(limitMatch[1]) : 100;
    const rows = seed.communications
      .filter((m) => m.contact_id === contactId)
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
      .slice(-limit);
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM communications m[\s\S]*WHERE m\.customer_id = \$1/i.test(sql)) {
    const custId = String(params[0] ?? "");
    const limit = Number(params[1] ?? 25);
    const rows = seed.communications
      .filter(
        (m) =>
          m.customer_id === custId ||
          shipById(m.shipment_id)?.customer_id === custId,
      )
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit)
      .map((m) => ({
        channel: m.channel,
        direction: m.direction,
        body: m.body,
        created_at: m.created_at,
        reference: shipById(m.shipment_id)?.reference ?? null,
      }));
    return ok(rows);
  }

  if (/SELECT count\(\*\)::text AS n FROM communications/i.test(sql)) {
    return ok([{ n: String(seed.communications.length) }]);
  }

  if (/FROM communications m/i.test(sql) && !/FROM channel_contacts c/i.test(sql)) {
    const rows = [...seed.communications]
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, 100)
      .map((m) => ({
        ...m,
        reference: shipById(m.shipment_id)?.reference ?? null,
      }));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/UPDATE shipments[\s\S]*SET plan = (?:COALESCE\(plan,\s*'\{\}'::jsonb\)\s*\|\|\s*)?\$1::jsonb/i.test(sql)) {
    const rawPlan = params[0];
    let parsedPlan: Record<string, unknown> = {};
    if (typeof rawPlan === "string") {
      try {
        parsedPlan = JSON.parse(rawPlan) as Record<string, unknown>;
      } catch {
        parsedPlan = {};
      }
    } else if (rawPlan && typeof rawPlan === "object") {
      parsedPlan = rawPlan as Record<string, unknown>;
    }
    const targetRefOrId = String(params[1] ?? "");
    const ship = seed.shipments.find(
      (s) => s.id === targetRefOrId || s.reference.toUpperCase() === targetRefOrId.toUpperCase(),
    );
    if (ship) {
      ship.plan = { ...(ship.plan ?? {}), ...parsedPlan };
      ship.updated_at = new Date();
      saveLocalStore(store);
      return ok([{ id: ship.id, reference: ship.reference }], 1);
    }
    return ok([], 0);
  }

  if (/INSERT INTO communications/i.test(sql)) {
    const id = `comm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const colsMatch = sql.match(/INSERT INTO communications\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]+)\)/i);
    if (colsMatch) {
      const colNames = colsMatch[1].split(",").map((c) => c.trim().toLowerCase());
      const rawValues = colsMatch[2];
      const tokens: string[] = [];
      let current = "";
      let inQuote = false;
      let parenDepth = 0;
      for (let i = 0; i < rawValues.length; i += 1) {
        const ch = rawValues[i];
        if (ch === "'") {
          if (inQuote && rawValues[i + 1] === "'") {
            current += "'";
            i += 1;
            continue;
          }
          inQuote = !inQuote;
          current += ch;
          continue;
        }
        if (!inQuote) {
          if (ch === "(") parenDepth += 1;
          else if (ch === ")") {
            if (parenDepth === 0) break;
            parenDepth -= 1;
          } else if (ch === "," && parenDepth === 0) {
            tokens.push(current.trim());
            current = "";
            continue;
          }
        }
        current += ch;
      }
      if (current.trim()) tokens.push(current.trim());

      const resolveVal = (token: string | undefined): unknown => {
        if (!token) return null;
        const paramMatch = token.match(/^\$(\d+)/);
        if (paramMatch) {
          return params[Number(paramMatch[1]) - 1] ?? null;
        }
        if (/^null$/i.test(token)) return null;
        if (/^true$/i.test(token)) return true;
        if (/^false$/i.test(token)) return false;
        const strMatch = token.match(/^'([\s\S]*)'$/);
        if (strMatch) return strMatch[1];
        return token;
      };

      const rowMap: Record<string, unknown> = {};
      colNames.forEach((col, idx) => {
        rowMap[col] = resolveVal(tokens[idx]);
      });

      const dirRaw = String(rowMap.direction ?? "INBOUND").toUpperCase();
      const direction = dirRaw === "OUTBOUND" ? "OUTBOUND" : "INBOUND";
      const channel = String(rowMap.channel ?? "WIDGET").toUpperCase();
      const state = String(rowMap.state ?? (direction === "OUTBOUND" ? "SENT" : "RECEIVED")).toUpperCase();

      seed.communications.push({
        id,
        shipment_id: rowMap.shipment_id != null ? String(rowMap.shipment_id) : null,
        customer_id: rowMap.customer_id != null ? String(rowMap.customer_id) : null,
        contact_id: rowMap.contact_id != null ? String(rowMap.contact_id) : null,
        channel,
        direction,
        recipient: rowMap.recipient != null ? String(rowMap.recipient) : null,
        subject: rowMap.subject != null ? String(rowMap.subject) : null,
        body: String(rowMap.body ?? ""),
        state,
        safety_checked: rowMap.safety_checked != null ? Boolean(rowMap.safety_checked) : true,
        created_at: new Date(),
      });
    } else {
      const isOutbound = /'OUTBOUND'/i.test(sql) || String(params[2] ?? "").toUpperCase() === "OUTBOUND";
      const channelMatch = sql.match(/'(EMAIL|WIDGET|PORTAL|TELEGRAM|WHATSAPP)'/i);
      seed.communications.push({
        id,
        shipment_id: params[0] != null ? String(params[0]) : null,
        customer_id: null,
        contact_id: params[1] != null ? String(params[1]) : null,
        channel: channelMatch ? channelMatch[1].toUpperCase() : String(params[2] ?? "WIDGET").toUpperCase(),
        direction: isOutbound ? "OUTBOUND" : "INBOUND",
        recipient: params[4] != null ? String(params[4]) : params[3] != null ? String(params[3]) : null,
        subject: null,
        body: String(params[3] ?? params[2] ?? ""),
        state: isOutbound ? "SENT" : "RECEIVED",
        safety_checked: true,
        created_at: new Date(),
      });
    }
    saveLocalStore(store);
    return ok([{ id }], 1);
  }

  if (/UPDATE channel_contacts[\s\S]*escalated_at/i.test(sql)) {
    const reason = params[0] != null ? String(params[0]) : "Escalated by AI support";
    const contactId = String(params[1] ?? "");
    const c = seed.contacts.find((x) => x.id === contactId);
    if (c) {
      c.escalated_at = new Date();
      c.escalation_reason = reason;
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE channel_contacts[\s\S]*SET draft/i.test(sql)) {
    let draftObj: Record<string, unknown> | null = null;
    if (params[0] != null) {
      try {
        draftObj =
          typeof params[0] === "string"
            ? (JSON.parse(params[0]) as Record<string, unknown>)
            : (params[0] as Record<string, unknown>);
      } catch {
        draftObj = null;
      }
    }
    const contactId = String(params[1] ?? "");
    const c = seed.contacts.find((x) => x.id === contactId);
    if (c) {
      c.draft = draftObj;
      c.last_seen_at = new Date();
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE channel_contacts[\s\S]*SET last_shipment_id/i.test(sql)) {
    const shipmentId = params[0] != null ? String(params[0]) : null;
    const contactId = String(params[1] ?? "");
    const c = seed.contacts.find((x) => x.id === contactId);
    if (c) {
      c.last_shipment_id = shipmentId;
      if (/draft\s*=\s*NULL/i.test(sql)) {
        c.draft = null;
      }
      c.last_seen_at = new Date();
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/INSERT INTO channel_contacts/i.test(sql)) {
    const literalChannelMatch = sql.match(/VALUES\s*\(\s*'(WIDGET|WHATSAPP|TELEGRAM|GMAIL|PORTAL)'/i);
    const channel = literalChannelMatch
      ? literalChannelMatch[1].toUpperCase()
      : String(params[0] ?? "WIDGET").toUpperCase();
    const offset = literalChannelMatch ? 0 : 1;
    const extId = String(params[offset] ?? "");
    const displayName = String(params[offset + 1] ?? "Customer");
    const shipmentId = params[offset + 2] != null ? String(params[offset + 2]) : null;
    let existing = seed.contacts.find(
      (c) => c.channel === channel && c.external_id === extId,
    );
    if (existing) {
      existing.last_seen_at = new Date();
      if (displayName && displayName !== "Customer") {
        existing.display_name = displayName;
      }
      if (shipmentId) existing.last_shipment_id = shipmentId;
    } else {
      existing = {
        id: `ct-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        channel,
        external_id: extId,
        display_name: displayName,
        escalated_at: null,
        escalation_reason: null,
        draft: null,
        last_seen_at: new Date(),
        last_shipment_id: shipmentId,
      };
      seed.contacts.push(existing);
    }
    saveLocalStore(store);
    return ok(
      [{ id: existing.id, last_shipment_id: existing.last_shipment_id, draft: existing.draft }],
      1,
    );
  }

  if (/FROM channel_contacts c[\s\S]*c\.channel = (?:'WIDGET'|\$1) AND c\.external_id = \$(?:1|2)/i.test(sql)) {
    const literalWidget = /c\.channel = 'WIDGET'/i.test(sql);
    const channel = literalWidget ? "WIDGET" : String(params[0] ?? "WIDGET").toUpperCase();
    const extId = String(literalWidget ? params[0] : params[1] ?? "");
    const c = seed.contacts.find(
      (x) => x.channel === channel && x.external_id === extId,
    );
    if (!c) return ok([]);
    return ok([
      {
        id: c.id,
        last_ref: shipById(c.last_shipment_id)?.reference ?? null,
        draft: c.draft,
      },
    ]);
  }

  if (/FROM channel_contacts\b/i.test(sql)) {
    const rows = [...seed.contacts]
      .sort((a, b) => {
        if (a.escalated_at && !b.escalated_at) return -1;
        if (!a.escalated_at && b.escalated_at) return 1;
        return b.last_seen_at.getTime() - a.last_seen_at.getTime();
      })
      .map((c) => {
        const msgs = seed.communications
          .filter((m) => m.contact_id === c.id)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
        return {
          id: c.id,
          channel: c.channel,
          external_id: c.external_id,
          display_name: c.display_name,
          escalated_at: c.escalated_at,
          escalation_reason: c.escalation_reason,
          draft: c.draft,
          last_seen_at: c.last_seen_at,
          reference: shipById(c.last_shipment_id)?.reference ?? null,
          messages: String(msgs.length),
          last_message: msgs[0]?.body ?? null,
          last_direction: msgs[0]?.direction ?? null,
        };
      });
    return ok(rows);
  }

  // 23. Throughput (14-day sparkline)
  if (/FROM generate_series\(/i.test(sql)) {
    const days: { day: string; created: string; closed: string }[] = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86_400_000);
      const label = d.toLocaleDateString("en-US", {
        month: "short",
        day: "2-digit",
      });
      const dayStart = new Date(d);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      const actualCreated = seed.shipments.filter(
        (s) => s.created_at >= dayStart && s.created_at < dayEnd,
      ).length;
      const actualClosed = seed.shipments.filter(
        (s) =>
          s.state === "CLOSED" && s.updated_at >= dayStart && s.updated_at < dayEnd,
      ).length;
      days.push({
        day: label,
        created: String(actualCreated),
        closed: String(actualClosed),
      });
    }
    return ok(days);
  }

  // 24. Settings: Channel connections, Policy, Currencies, FX rates, Migrations
  const sanitizeChannelForDashboard = (c: (typeof seed.channels)[number]) => {
    const safeConfig = { ...(c.config ?? {}) };
    delete safeConfig.bot_token;
    delete safeConfig.access_token;
    delete safeConfig.verify_token;
    delete safeConfig.app_password;
    return {
      channel: c.channel,
      display_name: c.display_name,
      state: c.state,
      enabled: c.enabled,
      config: safeConfig,
      has_credentials: Boolean(c.credentials || c.config?.bot_token || c.has_credentials),
      verified_at: c.verified_at,
      last_inbound_at: c.last_inbound_at,
      last_error: c.last_error,
    };
  };

  const extractWhereChannel = (queryText: string, queryParams: unknown[]): string => {
    const paramMatch = queryText.match(/WHERE\s+channel\s*=\s*\$(\d+)/i);
    if (paramMatch) {
      return String(queryParams[Number(paramMatch[1]) - 1] ?? "").toUpperCase();
    }
    const litMatch = queryText.match(/WHERE\s+channel\s*=\s*'([A-Za-z0-9_]+)'/i);
    return litMatch ? litMatch[1].toUpperCase() : "";
  };

  if (/UPDATE\s+channel_connections\s+SET\s+last_inbound_at/i.test(sql)) {
    const chName = extractWhereChannel(sql, params) || String(params[0] ?? "").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.last_inbound_at = new Date();
      saveLocalStore(store);
    }
    return ok([], ch ? 1 : 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+cursor\s*=\s*\$1/i.test(sql)) {
    const cursorVal = params[0] != null ? String(params[0]) : null;
    const chName = extractWhereChannel(sql, params) || String(params[1] ?? "TELEGRAM").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.cursor = cursorVal;
      if (/last_inbound_at\s*=\s*now\(\)/i.test(sql)) {
        ch.last_inbound_at = new Date();
      }
      if (/last_error\s*=\s*NULL/i.test(sql)) {
        ch.last_error = null;
      }
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+last_error\s*=\s*\$1/i.test(sql)) {
    const errVal = params[0] != null ? String(params[0]) : null;
    const chName = extractWhereChannel(sql, params) || String(params[1] ?? "TELEGRAM").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.last_error = errVal;
      if (/state\s*=\s*'ERROR'/i.test(sql)) {
        ch.state = "ERROR";
        ch.enabled = false;
      }
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+credentials\s*=\s*NULL/i.test(sql)) {
    const chName = extractWhereChannel(sql, params) || String(params[0] ?? "").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.credentials = null;
      ch.config = {};
      ch.enabled = false;
      ch.state = "UNCONFIGURED";
      ch.verified_at = null;
      ch.last_error = null;
      ch.cursor = null;
      ch.has_credentials = false;
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+enabled\s*=\s*\$1/i.test(sql)) {
    const enabledVal = Boolean(params[0]);
    const chName = extractWhereChannel(sql, params) || String(params[1] ?? "").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.enabled = enabledVal;
      saveLocalStore(store);
      return ok([], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+config\s*=\s*\$1/i.test(sql)) {
    let nextConfig: Record<string, unknown> = {};
    if (typeof params[0] === "string") {
      try {
        nextConfig = JSON.parse(params[0]) as Record<string, unknown>;
      } catch {
        nextConfig = {};
      }
    } else if (params[0] && typeof params[0] === "object") {
      nextConfig = params[0] as Record<string, unknown>;
    }
    const nextEnabled = Boolean(params[1]);
    const chName = extractWhereChannel(sql, params) || String(params[2] ?? "WIDGET").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.config = { ...(ch.config ?? {}), ...nextConfig };
      ch.state = "VERIFIED";
      ch.verified_at = ch.verified_at ?? new Date();
      ch.last_error = null;
      ch.enabled = nextEnabled;
      saveLocalStore(store);
      return ok([sanitizeChannelForDashboard(ch) as unknown as Record<string, unknown>], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE\s+channel_connections\s+SET\s+credentials\s*=\s*\$1/i.test(sql)) {
    const rawCreds = params[0];
    const credStr =
      Buffer.isBuffer(rawCreds)
        ? rawCreds.toString("utf8")
        : rawCreds != null
          ? String(rawCreds)
          : null;
    let nextConfig: Record<string, unknown> = {};
    if (typeof params[1] === "string") {
      try {
        nextConfig = JSON.parse(params[1]) as Record<string, unknown>;
      } catch {
        nextConfig = {};
      }
    } else if (params[1] && typeof params[1] === "object") {
      nextConfig = params[1] as Record<string, unknown>;
    }
    const nextState = String(params[2] ?? "VERIFIED");
    const isOk = Boolean(params[3]);
    const nextErr = params[4] != null ? String(params[4]) : null;
    const nextEnabled = Boolean(params[5]);
    const chName = extractWhereChannel(sql, params) || String(params[6] ?? "").toUpperCase();
    const ch = seed.channels.find((c) => c.channel === chName);
    if (ch) {
      ch.credentials = credStr;
      ch.has_credentials = Boolean(credStr);
      ch.config = nextConfig;
      ch.state = nextState;
      ch.verified_at = isOk ? new Date() : ch.verified_at;
      ch.last_error = nextErr;
      ch.enabled = nextEnabled;
      saveLocalStore(store);
      return ok([sanitizeChannelForDashboard(ch) as unknown as Record<string, unknown>], 1);
    }
    return ok([], 0);
  }

  if (/SELECT\s+org_id,\s*channel,\s*credentials/i.test(sql)) {
    const filterChannel = extractWhereChannel(sql, params) || null;
    const rows = seed.channels
      .filter((c) => (!filterChannel || c.channel === filterChannel))
      .filter((c) => !/enabled\s*=\s*true/i.test(sql) || (c.enabled && c.state === "VERIFIED"))
      .map((c) => ({
        org_id: scopedOrgId,
        channel: c.channel,
        credentials: c.credentials ?? null,
        config: c.config ?? {},
        cursor: c.cursor ?? null,
        state: c.state,
        enabled: c.enabled,
      }));
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/FROM\s+channel_connections[\s\S]*WHERE\s+channel\s*=\s*(?:\$\d+|'[A-Za-z0-9_]+')/i.test(sql)) {
    const chName = extractWhereChannel(sql, params);
    const includeCreds = /\bcredentials\b/i.test(sql) && !/credentials IS NOT NULL/i.test(sql);
    return ok(
      seed.channels
        .filter((c) => c.channel === chName)
        .map((c) =>
          includeCreds ? (c as unknown as Record<string, unknown>) : sanitizeChannelForDashboard(c),
        ) as unknown as Record<string, unknown>[],
    );
  }

  if (/FROM\s+channel_connections/i.test(sql)) {
    return ok(
      seed.channels.map(sanitizeChannelForDashboard) as unknown as Record<string, unknown>[],
    );
  }

  if (/FROM policies/i.test(sql)) {
    return ok([...seed.policies] as unknown as Record<string, unknown>[]);
  }

  if (/FROM currencies/i.test(sql)) {
    return ok([...seed.currencies] as unknown as Record<string, unknown>[]);
  }

  if (/FROM fx_rates/i.test(sql)) {
    return ok([...seed.fxRates] as unknown as Record<string, unknown>[]);
  }

  if (/FROM schema_migrations/i.test(sql)) {
    return ok([...seed.migrations] as unknown as Record<string, unknown>[]);
  }

  // 25. Universal Integrations (connectors, sync events, telemetry, inventory)
  if (/^CREATE\s+(?:TABLE|INDEX)/i.test(sql)) {
    return ok([], 0);
  }

  if (/FROM\s+integration_connectors\s+WHERE\s+api_key_hash\s*=\s*\$1/i.test(sql)) {
    const hash = String(params[0] ?? "");
    const found = seed.integrationConnectors.find((c) => c.api_key_hash === hash);
    return found ? ok([found as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM\s+integration_connectors\s+WHERE\s+id\s*=\s*\$1\s+AND\s+org_id\s*=\s*\$2/i.test(sql)) {
    const id = String(params[0] ?? "");
    const orgId = String(params[1] ?? "");
    const found = seed.integrationConnectors.find(
      (c) => c.id === id && c.org_id === orgId,
    );
    return found ? ok([found as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM\s+integration_connectors\s+WHERE\s+org_id\s*=\s*\$1/i.test(sql)) {
    const orgId = String(params[0] ?? "");
    const rows = seed.integrationConnectors
      .filter((c) => c.org_id === orgId)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/INSERT INTO integration_connectors/i.test(sql)) {
    const now = new Date();
    const parseJsonArr = (val: unknown): string[] => {
      if (Array.isArray(val)) return val.map(String);
      if (typeof val === "string") {
        try {
          const p = JSON.parse(val);
          return Array.isArray(p) ? p.map(String) : [];
        } catch {
          return [];
        }
      }
      return [];
    };
    const parseJsonObj = (val: unknown): Record<string, string> => {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        return val as Record<string, string>;
      }
      if (typeof val === "string") {
        try {
          const p = JSON.parse(val);
          return p && typeof p === "object" ? (p as Record<string, string>) : {};
        } catch {
          return {};
        }
      }
      return {};
    };
    const rec = {
      id: String(params[0] ?? `conn-${Date.now()}`),
      org_id: String(params[1] ?? ""),
      name: String(params[2] ?? "Connector"),
      system_type: String(params[3] ?? "custom_rest_webhook"),
      category: String(params[4] ?? "CUSTOM"),
      connection_mode: (String(params[14] ?? "PUSH_WEBHOOK") as
        | "PUSH_WEBHOOK"
        | "PULL_API"
        | "POSTGRES_DB"
        | "WEBSITE_EMBED"
        | "FILE_IMPORT"),
      status: (String(params[5] ?? "ACTIVE") as "ACTIVE" | "PAUSED"),
      autonomy_mode: (String(params[6] ?? "FULL_AUTONOMOUS") as
        | "FULL_AUTONOMOUS"
        | "ASSISTED_APPROVAL"
        | "SYNC_ONLY"),
      auto_takeover: params[15] !== undefined ? Boolean(params[15]) : true,
      api_key_prefix: String(params[7] ?? ""),
      api_key_hash: String(params[8] ?? ""),
      webhook_secret_hash: String(params[9] ?? ""),
      outbound_webhook_url: params[10] != null ? String(params[10]) : null,
      outbound_events: parseJsonArr(params[11]),
      source_url: params[16] != null ? String(params[16]) : null,
      source_auth_sealed: params[17] != null ? String(params[17]) : null,
      db_config_sealed: params[18] != null ? String(params[18]) : null,
      db_tables: parseJsonArr(params[19]),
      field_mapping: parseJsonObj(params[12]),
      created_by: String(params[13] ?? "operator"),
      created_at: now,
      updated_at: now,
      last_sync_at: null,
      events_processed: 0,
      errors_count: 0,
    };
    seed.integrationConnectors.unshift(rec);
    saveLocalStore(store);
    return ok([rec as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE\s+integration_connectors\s+SET\s+api_key_prefix\s*=\s*\$1/i.test(sql)) {
    const id = String(params[3] ?? "");
    const orgId = String(params[4] ?? "");
    const c = seed.integrationConnectors.find((x) => x.id === id && x.org_id === orgId);
    if (!c) return ok([], 0);
    c.api_key_prefix = String(params[0] ?? c.api_key_prefix);
    c.api_key_hash = String(params[1] ?? c.api_key_hash);
    c.webhook_secret_hash = String(params[2] ?? c.webhook_secret_hash);
    c.updated_at = new Date();
    saveLocalStore(store);
    return ok([c as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE\s+integration_connectors\s+SET\s+events_processed\s*=\s*events_processed\s*\+\s*\$1/i.test(sql)) {
    const incProcessed = Number(params[0] ?? 0);
    const incErrors = Number(params[1] ?? 0);
    const id = String(params[2] ?? "");
    const c = seed.integrationConnectors.find((x) => x.id === id);
    if (!c) return ok([], 0);
    c.events_processed += incProcessed;
    c.errors_count += incErrors;
    c.last_sync_at = new Date();
    c.updated_at = new Date();
    saveLocalStore(store);
    return ok([c as unknown as Record<string, unknown>], 1);
  }

  if (/UPDATE\s+integration_connectors\s+SET\s+name\s*=\s*\$1/i.test(sql)) {
    const hasExtended = params.length >= 13;
    const id = String(params[hasExtended ? 11 : 6] ?? "");
    const orgId = String(params[hasExtended ? 12 : 7] ?? "");
    const c = seed.integrationConnectors.find((x) => x.id === id && x.org_id === orgId);
    if (!c) return ok([], 0);
    c.name = String(params[0] ?? c.name);
    c.status = String(params[1] ?? c.status) as "ACTIVE" | "PAUSED";
    c.autonomy_mode = String(params[2] ?? c.autonomy_mode) as
      | "FULL_AUTONOMOUS"
      | "ASSISTED_APPROVAL"
      | "SYNC_ONLY";
    c.outbound_webhook_url = params[3] != null ? String(params[3]) : null;
    try {
      c.outbound_events =
        typeof params[4] === "string"
          ? JSON.parse(params[4])
          : Array.isArray(params[4])
            ? (params[4] as string[])
            : c.outbound_events;
    } catch {
      // keep existing
    }
    try {
      c.field_mapping =
        typeof params[5] === "string"
          ? JSON.parse(params[5])
          : ((params[5] as Record<string, string>) ?? c.field_mapping);
    } catch {
      // keep existing
    }
    if (hasExtended) {
      c.auto_takeover = Boolean(params[6]);
      c.source_url = params[7] != null ? String(params[7]) : null;
      c.source_auth_sealed = params[8] != null ? String(params[8]) : null;
      c.db_config_sealed = params[9] != null ? String(params[9]) : null;
      try {
        c.db_tables =
          typeof params[10] === "string"
            ? JSON.parse(params[10])
            : Array.isArray(params[10])
              ? (params[10] as string[])
              : (c.db_tables ?? []);
      } catch {
        // keep existing
      }
    }
    c.updated_at = new Date();
    saveLocalStore(store);
    return ok([c as unknown as Record<string, unknown>], 1);
  }

  if (/DELETE\s+FROM\s+integration_connectors\s+WHERE\s+id\s*=\s*\$1\s+AND\s+org_id\s*=\s*\$2/i.test(sql)) {
    const id = String(params[0] ?? "");
    const orgId = String(params[1] ?? "");
    const before = seed.integrationConnectors.length;
    seed.integrationConnectors = seed.integrationConnectors.filter(
      (c) => !(c.id === id && c.org_id === orgId),
    );
    if (seed.integrationConnectors.length !== before) saveLocalStore(store);
    return ok([], before - seed.integrationConnectors.length);
  }

  if (/FROM\s+integration_events\s+WHERE\s+org_id\s*=\s*\$1\s+AND\s+connector_id\s*=\s*\$2\s+AND\s+idempotency_key\s*=\s*\$3/i.test(sql)) {
    const orgId = String(params[0] ?? "");
    const connectorId = String(params[1] ?? "");
    const key = String(params[2] ?? "");
    const found = seed.integrationEvents.find(
      (e) =>
        e.org_id === orgId &&
        e.connector_id === connectorId &&
        e.idempotency_key === key &&
        e.status === "PROCESSED",
    );
    return found ? ok([found as unknown as Record<string, unknown>], 1) : ok([]);
  }

  if (/FROM\s+integration_events\s+WHERE\s+org_id\s*=\s*\$1/i.test(sql)) {
    const orgId = String(params[0] ?? "");
    const limit = Number(params[1] ?? 50);
    const rows = seed.integrationEvents
      .filter((e) => e.org_id === orgId)
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(0, limit);
    return ok(rows as unknown as Record<string, unknown>[]);
  }

  if (/INSERT INTO integration_events/i.test(sql)) {
    const parseJson = <T,>(val: unknown, fallback: T): T => {
      if (val && typeof val === "object") return val as T;
      if (typeof val === "string") {
        try {
          return JSON.parse(val) as T;
        } catch {
          return fallback;
        }
      }
      return fallback;
    };
    const ev = {
      id: String(params[0] ?? `iev-${Date.now()}`),
      org_id: String(params[1] ?? ""),
      connector_id: String(params[2] ?? ""),
      connector_name: String(params[3] ?? ""),
      direction: (String(params[4] ?? "INBOUND") as "INBOUND" | "OUTBOUND"),
      format: String(params[5] ?? "JSON"),
      entity_type: String(params[6] ?? "ORDER"),
      status: (String(params[7] ?? "PROCESSED") as
        | "PROCESSED"
        | "DUPLICATE"
        | "FAILED"
        | "DELIVERED"),
      idempotency_key: params[8] != null ? String(params[8]) : null,
      external_ref: params[9] != null ? String(params[9]) : null,
      shipment_ref: params[10] != null ? String(params[10]) : null,
      order_ref: params[11] != null ? String(params[11]) : null,
      mapped_by: String(params[12] ?? "HEURISTIC"),
      summary: String(params[13] ?? ""),
      delegated_agents: parseJson<string[]>(params[14], []),
      raw_preview: String(params[15] ?? ""),
      normalized_payload: parseJson<Record<string, unknown>>(params[16], {}),
      outbound_status: params[17] != null ? String(params[17]) : null,
      latency_ms: Number(params[18] ?? 0),
      error: params[19] != null ? String(params[19]) : null,
      created_at: new Date(),
    };
    seed.integrationEvents.unshift(ev);
    if (seed.integrationEvents.length > 250) {
      seed.integrationEvents = seed.integrationEvents.slice(0, 250);
    }
    saveLocalStore(store);
    return ok([ev as unknown as Record<string, unknown>], 1);
  }

  // Telemetry vehicle GPS update
  if (/UPDATE conveyances[\s\S]*last_lat/i.test(sql)) {
    const lat = String(params[0] ?? "");
    const lon = String(params[1] ?? "");
    const speed = params[2] != null ? String(params[2]) : null;
    const reg = String(params[3] ?? "").trim().toUpperCase();
    const conv = seed.conveyances.find((c) => c.registration.toUpperCase() === reg);
    if (conv) {
      conv.last_lat = lat;
      conv.last_lon = lon;
      conv.last_speed = speed;
      conv.last_seen_at = new Date();
      saveLocalStore(store);
      return ok([{ id: conv.id, registration: conv.registration }], 1);
    }
    // Create a tracked external fleet conveyance if unseen so GPS telemetry shows on Fleet immediately
    const newConv = {
      id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mode: "ROAD",
      kind: "EXTERNAL_GPS",
      registration: reg || `TRK-${Date.now().toString().slice(-4)}`,
      carrier_code: "EXT",
      carrier_name: "External Connected Fleet",
      capacity_kg: "15000",
      capacity_cbm: "45",
      reefer: false,
      hazmat_certified: false,
      active: true,
      assigned_to: null,
      leg_state: "IN_TRANSIT",
      last_seen_at: new Date(),
      last_lat: lat,
      last_lon: lon,
      last_speed: speed,
    };
    seed.conveyances.unshift(newConv);
    saveLocalStore(store);
    return ok([{ id: newConv.id, registration: newConv.registration }], 1);
  }

  // Warehouse inventory sync upsert
  if (/INSERT INTO inventory/i.test(sql)) {
    const wh = String(params[0] ?? "MAIN-WH").trim().toUpperCase();
    const sku = String(params[1] ?? "SKU-UNKNOWN").trim().toUpperCase();
    const onHand = Math.max(0, Math.round(Number(params[2] ?? 0)));
    const reserved = Math.max(0, Math.round(Number(params[3] ?? 0)));
    const available = Math.max(0, onHand - reserved);
    const existing = seed.inventory.find(
      (i) => i.warehouse.toUpperCase() === wh && i.sku.toUpperCase() === sku,
    );
    if (existing) {
      existing.on_hand = onHand;
      existing.reserved = reserved;
      existing.available = available;
    } else {
      seed.inventory.unshift({
        warehouse: wh,
        sku,
        on_hand: onHand,
        reserved,
        available,
      });
    }
    saveLocalStore(store);
    return ok([{ warehouse: wh, sku, on_hand: onHand, reserved, available }], 1);
  }

  // 26. Full-Enterprise Entity Upserts (Customers, Warehouses, Locations, Carriers, Fleet, Drivers, Legs, Quotes, Approvals, Autonomous Booking)
  if (/INSERT INTO customers/i.test(sql)) {
    const code = String(params[0] ?? "").trim().toUpperCase() || `CUST-${Date.now().toString().slice(-4)}`;
    const name = String(params[1] ?? code).trim();
    const slaHours = params[2] != null && Number.isFinite(Number(params[2])) ? Number(params[2]) : null;
    const paymentTerms = params[3] != null ? String(params[3]) : null;
    const defaultCurrency = String(params[4] ?? "USD").toUpperCase();
    let contacts: { name?: string; email?: string; phone?: string }[] = [];
    if (typeof params[5] === "string") {
      try {
        const parsed = JSON.parse(params[5]);
        if (Array.isArray(parsed)) contacts = parsed;
      } catch {
        // ignore
      }
    } else if (Array.isArray(params[5])) {
      contacts = params[5] as { name?: string; email?: string; phone?: string }[];
    }
    const existing = seed.customers.find(
      (c) => c.code.toUpperCase() === code || c.name.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      existing.name = name || existing.name;
      if (slaHours != null) existing.sla_hours = slaHours;
      if (paymentTerms) existing.payment_terms = paymentTerms;
      if (defaultCurrency) existing.default_currency = defaultCurrency;
      if (contacts.length > 0) existing.contacts = contacts;
      saveLocalStore(store);
      return ok([{ id: existing.id, code: existing.code, name: existing.name }], 1);
    }
    const rec = {
      id: `cust-${randomUUID().slice(0, 8)}`,
      code,
      name,
      sla_hours: slaHours,
      payment_terms: paymentTerms,
      default_currency: defaultCurrency,
      contacts,
      active: true,
    };
    seed.customers.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, code: rec.code, name: rec.name }], 1);
  }

  if (/UPDATE customers\s+SET/i.test(sql)) {
    const name = String(params[0] ?? "").trim();
    const slaHours = params[1] != null && Number.isFinite(Number(params[1])) ? Number(params[1]) : null;
    const paymentTerms = params[2] != null ? String(params[2]).trim() || null : null;
    const defaultCurrency = String(params[3] ?? "NGN").trim().toUpperCase() || "NGN";
    let contacts: { name?: string; email?: string; phone?: string; role?: string }[] = [];
    if (typeof params[4] === "string") {
      try {
        const parsed = JSON.parse(params[4]);
        if (Array.isArray(parsed)) contacts = parsed;
      } catch {
        // ignore
      }
    } else if (Array.isArray(params[4])) {
      contacts = params[4] as { name?: string; email?: string; phone?: string; role?: string }[];
    }
    const active = params[5] !== undefined ? Boolean(params[5]) : true;
    const idOrCode = String(params[6] ?? "");
    const existing = seed.customers.find(
      (c) => c.id === idOrCode || c.code.toUpperCase() === idOrCode.toUpperCase(),
    );
    if (!existing) return ok([], 0);
    if (name) existing.name = name;
    existing.sla_hours = slaHours;
    existing.payment_terms = paymentTerms;
    existing.default_currency = defaultCurrency;
    existing.contacts = contacts;
    existing.active = active;
    saveLocalStore(store);
    return ok([{ id: existing.id, code: existing.code, name: existing.name }], 1);
  }

  if (/INSERT INTO locations/i.test(sql)) {
    const type = (String(params[0] ?? "WAREHOUSE").toUpperCase() as
      | "WAREHOUSE"
      | "PORT"
      | "AIRPORT"
      | "RAIL_TERMINAL");
    const name = String(params[1] ?? "Logistics Hub").trim();
    const code = String(params[2] ?? "").trim().toUpperCase() || name.slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const cityName = String(params[3] ?? "").trim();
    const country = String(params[4] ?? "").trim();
    const lat = params[5] != null ? String(params[5]) : "";
    const lon = params[6] != null ? String(params[6]) : "";
    const existing = seed.locations.find(
      (l) => l.code.toUpperCase() === code || (cityName && l.city.toLowerCase() === cityName.toLowerCase() && l.name.toLowerCase() === name.toLowerCase()),
    );
    if (existing) {
      existing.name = name || existing.name;
      if (cityName) existing.city = cityName;
      if (country) existing.country = country;
      if (lat) existing.latitude = lat;
      if (lon) existing.longitude = lon;
      saveLocalStore(store);
      return ok([{ id: existing.id, code: existing.code }], 1);
    }
    const rec = {
      id: `loc-${randomUUID().slice(0, 8)}`,
      type: ["WAREHOUSE", "PORT", "AIRPORT", "RAIL_TERMINAL"].includes(type) ? type : "WAREHOUSE",
      name,
      code,
      city: cityName,
      country,
      latitude: lat,
      longitude: lon,
    };
    seed.locations.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, code: rec.code }], 1);
  }

  if (/INSERT INTO warehouses/i.test(sql)) {
    const hasLocationId = /\blocation_id\b/i.test(sql);
    const code = String(params[0] ?? "").trim().toUpperCase() || `WH-${Date.now().toString().slice(-4)}`;
    const name = String(params[1] ?? code).trim();
    const locRow = hasLocationId
      ? seed.locations.find((l) => l.id === String(params[2] ?? ""))
      : undefined;
    const leadHours = String((hasLocationId ? params[3] : params[2]) ?? "4");
    const hazmat = Boolean(hasLocationId ? params[4] : params[3]);
    const reefer = Boolean(hasLocationId ? params[5] : params[4]);
    const cityName = hasLocationId
      ? String(locRow?.city ?? "").trim()
      : String(params[5] ?? "").trim();
    const country = hasLocationId
      ? String(locRow?.country ?? "").trim()
      : String(params[6] ?? "").trim();
    const lat = hasLocationId
      ? (locRow?.latitude != null ? String(locRow.latitude) : "")
      : (params[7] != null ? String(params[7]) : "");
    const lon = hasLocationId
      ? (locRow?.longitude != null ? String(locRow.longitude) : "")
      : (params[8] != null ? String(params[8]) : "");
    const existing = seed.warehouses.find((w) => w.code.toUpperCase() === code);
    if (existing) {
      existing.name = name || existing.name;
      existing.dispatch_lead_hours = leadHours;
      existing.handles_hazmat = hazmat;
      existing.handles_reefer = reefer;
      if (cityName) existing.city = cityName;
      if (country) existing.country = country;
      if (lat) existing.latitude = lat;
      if (lon) existing.longitude = lon;
      saveLocalStore(store);
      return ok([{ id: existing.id, code: existing.code }], 1);
    }
    const rec = {
      id: `wh-${randomUUID().slice(0, 8)}`,
      code,
      name,
      dispatch_lead_hours: leadHours,
      handles_hazmat: hazmat,
      handles_reefer: reefer,
      active: true,
      city: cityName,
      country,
      latitude: lat,
      longitude: lon,
      skus: "0",
      on_hand: "0",
      reserved: "0",
    };
    seed.warehouses.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, code: rec.code }], 1);
  }

  if (/INSERT INTO carriers/i.test(sql)) {
    const code = String(params[0] ?? "").trim().toUpperCase() || `CAR-${Date.now().toString().slice(-4)}`;
    const name = String(params[1] ?? code).trim();
    let modes: string[] = ["ROAD"];
    if (Array.isArray(params[2])) {
      modes = params[2].map((m) => String(m).toUpperCase());
    } else if (typeof params[2] === "string") {
      try {
        const parsed = JSON.parse(params[2]);
        if (Array.isArray(parsed)) modes = parsed.map((m) => String(m).toUpperCase());
      } catch {
        modes = params[2].split(/[,;|\s]+/).filter(Boolean).map((m) => m.toUpperCase());
      }
    }
    const integration = String(params[3] ?? "API").toUpperCase();
    const approved = params[4] !== undefined ? Boolean(params[4]) : true;
    const onTime = String(params[5] ?? "0.95");
    const serviceScore = String(params[6] ?? "0.92");
    const existing = seed.carriers.find(
      (c) => c.code.toUpperCase() === code || c.name.toLowerCase() === name.toLowerCase(),
    );
    if (existing) {
      existing.name = name || existing.name;
      if (modes.length > 0) existing.modes = modes;
      existing.integration = integration;
      existing.approved = approved;
      existing.on_time_rate = onTime;
      existing.service_score = serviceScore;
      saveLocalStore(store);
      return ok([{ id: existing.id, code: existing.code, name: existing.name }], 1);
    }
    const rec = {
      id: `car-${randomUUID().slice(0, 8)}`,
      code,
      name,
      modes: modes.length > 0 ? modes : ["ROAD"],
      integration,
      approved,
      active: true,
      on_time_rate: onTime,
      damage_rate: "0.005",
      availability_rate: "0.96",
      service_score: serviceScore,
      shipments_count: 0,
    };
    seed.carriers.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, code: rec.code, name: rec.name }], 1);
  }

  if (/INSERT INTO conveyances/i.test(sql)) {
    const mode = String(params[0] ?? "ROAD").toUpperCase();
    const kind = String(params[1] ?? "TRUCK").toUpperCase();
    const registration = String(params[2] ?? "").trim().toUpperCase() || `UNIT-${Date.now().toString().slice(-4)}`;
    const carrierCode = String(params[3] ?? "OWN").trim().toUpperCase();
    const carrierName = String(params[4] ?? "Connected Fleet").trim();
    const capacityKg = String(params[5] ?? "15000");
    const capacityCbm = String(params[6] ?? "45");
    const reefer = Boolean(params[7]);
    const hazmat = Boolean(params[8]);
    const lat = params[9] != null ? String(params[9]) : null;
    const lon = params[10] != null ? String(params[10]) : null;
    const existing = seed.conveyances.find((c) => c.registration.toUpperCase() === registration);
    if (existing) {
      existing.mode = mode;
      existing.kind = kind;
      existing.carrier_code = carrierCode;
      existing.carrier_name = carrierName;
      existing.capacity_kg = capacityKg;
      existing.capacity_cbm = capacityCbm;
      existing.reefer = reefer;
      existing.hazmat_certified = hazmat;
      if (lat) existing.last_lat = lat;
      if (lon) existing.last_lon = lon;
      if (lat && lon) existing.last_seen_at = new Date();
      saveLocalStore(store);
      return ok([{ id: existing.id, registration: existing.registration }], 1);
    }
    const rec = {
      id: `conv-${randomUUID().slice(0, 8)}`,
      mode,
      kind,
      registration,
      carrier_code: carrierCode,
      carrier_name: carrierName,
      capacity_kg: capacityKg,
      capacity_cbm: capacityCbm,
      reefer,
      hazmat_certified: hazmat,
      active: true,
      assigned_to: null,
      leg_state: null,
      last_seen_at: lat && lon ? new Date() : null,
      last_lat: lat,
      last_lon: lon,
      last_speed: null,
    };
    seed.conveyances.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, registration: rec.registration }], 1);
  }

  if (/UPDATE conveyances SET assigned_to/i.test(sql)) {
    const ref = params[0] != null ? String(params[0]) : null;
    const legState = params[1] != null ? String(params[1]) : null;
    const id = String(params[2] ?? "");
    const c = seed.conveyances.find((x) => x.id === id);
    if (!c) return ok([], 0);
    c.assigned_to = ref;
    c.leg_state = legState;
    saveLocalStore(store);
    return ok([{ id: c.id, registration: c.registration }], 1);
  }

  if (/INSERT INTO drivers/i.test(sql)) {
    const colMatch = sql.match(
      /INSERT INTO drivers\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]+?)\)(?:\s*ON CONFLICT|\s*RETURNING|$)/i,
    );
    const cols = colMatch
      ? colMatch[1].split(",").map((c) => c.trim().toLowerCase())
      : [];
    const valsRaw = colMatch
      ? colMatch[2].split(",").map((v) => v.trim())
      : [];

    const readDriverCol = (colName: string, fallbackPos: number): unknown => {
      if (cols.length > 0) {
        const idx = cols.indexOf(colName);
        if (idx === -1) return undefined;
        const expr = valsRaw[idx] ?? "";
        const paramMatch = expr.match(/^\$(\d+)/);
        if (paramMatch) return params[Number(paramMatch[1]) - 1];
        const strMatch = expr.match(/^'([^']*)'/);
        if (strMatch) return strMatch[1];
        if (/^true$/i.test(expr)) return true;
        if (/^false$/i.test(expr)) return false;
        if (/^null$/i.test(expr)) return null;
        return undefined;
      }
      return params[fallbackPos];
    };

    const name = String(readDriverCol("name", 0) ?? "Driver").trim();
    const phone = String(readDriverCol("phone", 1) ?? "").trim();
    const licence =
      String(readDriverCol("licence_number", 2) ?? "").trim().toUpperCase() ||
      `LIC-${Date.now().toString().slice(-5)}`;
    const expiryRaw = readDriverCol("licence_expiry", 3);
    const parsedExpiry = expiryRaw ? new Date(String(expiryRaw)) : null;
    const expiry =
      parsedExpiry && !Number.isNaN(parsedExpiry.getTime())
        ? parsedExpiry
        : new Date(Date.now() + 365 * 86_400_000);
    const hazmat = Boolean(readDriverCol("hazmat_certified", 4));
    const carrierCode = String(readDriverCol("carrier_code", 5) ?? "OWN")
      .trim()
      .toUpperCase();
    const carrierName = String(
      readDriverCol("carrier_name", 6) ?? "Connected Fleet",
    ).trim();
    const latRaw = readDriverCol("current_lat", 7);
    const lonRaw = readDriverCol("current_lon", 8);
    const cityRaw = readDriverCol("current_city", 9);
    const currentLat =
      latRaw != null && String(latRaw).trim() !== "" ? String(latRaw) : null;
    const currentLon =
      lonRaw != null && String(lonRaw).trim() !== "" ? String(lonRaw) : null;
    const currentCity =
      cityRaw != null && String(cityRaw).trim() !== ""
        ? String(cityRaw).trim()
        : null;
    const dutyStatusRaw = String(
      readDriverCol("duty_status", 10) ?? "AVAILABLE",
    ).toUpperCase();
    const dutyStatus = (
      ["AVAILABLE", "ON_ROUTE", "RESTING", "OFF_DUTY"].includes(dutyStatusRaw)
        ? dutyStatusRaw
        : "AVAILABLE"
    ) as "AVAILABLE" | "ON_ROUTE" | "RESTING" | "OFF_DUTY";
    const hosDriveRaw = readDriverCol("hos_drive_remaining_hours", 11);
    const hosDrive =
      hosDriveRaw != null && Number.isFinite(Number(hosDriveRaw))
        ? Math.max(0, Math.min(11, Number(hosDriveRaw)))
        : 9.5;
    const hosDutyRaw = readDriverCol("hos_duty_remaining_hours", 12);
    const hosDuty =
      hosDutyRaw != null && Number.isFinite(Number(hosDutyRaw))
        ? Math.max(0, Math.min(14, Number(hosDutyRaw)))
        : 12.0;
    const vehicleRegRaw = readDriverCol("vehicle_registration", 13);
    const vehicleReg =
      vehicleRegRaw != null && String(vehicleRegRaw).trim() !== ""
        ? String(vehicleRegRaw).trim().toUpperCase()
        : null;
    const equipmentRaw = readDriverCol("equipment_type", 14);
    const equipmentType =
      equipmentRaw != null && String(equipmentRaw).trim() !== ""
        ? String(equipmentRaw).trim().toUpperCase()
        : "DRY_VAN";
    const reeferCapable = Boolean(
      readDriverCol("reefer_capable", 15) || equipmentType === "REEFER",
    );
    const payloadRaw = readDriverCol("max_payload_kg", 16);
    const maxPayloadKg =
      payloadRaw != null &&
      Number.isFinite(Number(payloadRaw)) &&
      Number(payloadRaw) > 0
        ? Number(payloadRaw)
        : 18000;
    const daysToExpiry = String(
      Math.floor((expiry.getTime() - Date.now()) / 86_400_000),
    );
    const existing = seed.drivers.find(
      (d) => d.licence_number.toUpperCase() === licence,
    );
    if (existing) {
      existing.name = name;
      if (phone) existing.phone = phone;
      existing.licence_expiry = expiry;
      existing.hazmat_certified = hazmat;
      existing.carrier_code = carrierCode;
      existing.carrier_name = carrierName;
      existing.days_to_expiry = daysToExpiry;
      if (currentLat !== null) existing.current_lat = currentLat;
      if (currentLon !== null) existing.current_lon = currentLon;
      if (currentCity !== null) existing.current_city = currentCity;
      if (currentLat !== null && currentLon !== null)
        existing.last_ping_at = new Date();
      existing.duty_status = dutyStatus;
      existing.hos_drive_remaining_hours = hosDrive;
      existing.hos_duty_remaining_hours = hosDuty;
      if (vehicleReg !== null) existing.vehicle_registration = vehicleReg;
      existing.equipment_type = equipmentType;
      existing.reefer_capable = reeferCapable;
      existing.max_payload_kg = maxPayloadKg;
      saveLocalStore(store);
      return ok([{ id: existing.id, name: existing.name }], 1);
    }
    const rec = {
      id: `drv-${randomUUID().slice(0, 8)}`,
      name,
      phone,
      licence_number: licence,
      licence_expiry: expiry,
      hazmat_certified: hazmat,
      active: true,
      carrier_code: carrierCode,
      carrier_name: carrierName,
      assigned_to: null,
      days_to_expiry: daysToExpiry,
      duty_status: dutyStatus,
      current_lat: currentLat,
      current_lon: currentLon,
      current_city: currentCity,
      last_ping_at: currentLat && currentLon ? new Date() : null,
      hos_drive_remaining_hours: hosDrive,
      hos_duty_remaining_hours: hosDuty,
      vehicle_registration: vehicleReg,
      equipment_type: equipmentType,
      reefer_capable: reeferCapable,
      max_payload_kg: maxPayloadKg,
    };
    seed.drivers.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, name: rec.name }], 1);
  }

  if (/UPDATE drivers[\s\S]*current_lat/i.test(sql)) {
    const driverId = String(params[0] ?? "");
    const lat = params[1] != null ? String(params[1]) : null;
    const lon = params[2] != null ? String(params[2]) : null;
    const cityVal = params[3] != null ? String(params[3]).trim() : null;
    const statusRaw = params[4] != null ? String(params[4]).toUpperCase() : null;
    const hosDrive = params[5] != null && Number.isFinite(Number(params[5])) ? Number(params[5]) : null;
    const hosDuty = params[6] != null && Number.isFinite(Number(params[6])) ? Number(params[6]) : null;
    const drv = seed.drivers.find((d) => d.id === driverId);
    if (!drv) return ok([], 0);
    if (lat !== null) drv.current_lat = lat;
    if (lon !== null) drv.current_lon = lon;
    if (cityVal !== null) drv.current_city = cityVal;
    if (lat !== null && lon !== null) drv.last_ping_at = new Date();
    if (statusRaw && ["AVAILABLE", "ON_ROUTE", "RESTING", "OFF_DUTY"].includes(statusRaw)) {
      drv.duty_status = statusRaw as "AVAILABLE" | "ON_ROUTE" | "RESTING" | "OFF_DUTY";
      if (statusRaw === "AVAILABLE") drv.assigned_to = null;
    }
    if (hosDrive !== null) drv.hos_drive_remaining_hours = Math.max(0, Math.min(11, hosDrive));
    if (hosDuty !== null) drv.hos_duty_remaining_hours = Math.max(0, Math.min(14, hosDuty));
    saveLocalStore(store);
    return ok([{ id: drv.id, name: drv.name }], 1);
  }

  if (/UPDATE drivers[\s\S]*assigned_to/i.test(sql)) {
    const ref = params[0] != null ? String(params[0]) : null;
    const statusRaw = params[1] != null ? String(params[1]).toUpperCase() : ref ? "ON_ROUTE" : "AVAILABLE";
    const driverId = String(params[2] ?? "");
    const drv = seed.drivers.find((d) => d.id === driverId);
    if (!drv) return ok([], 0);
    drv.assigned_to = ref;
    if (["AVAILABLE", "ON_ROUTE", "RESTING", "OFF_DUTY"].includes(statusRaw)) {
      drv.duty_status = statusRaw as "AVAILABLE" | "ON_ROUTE" | "RESTING" | "OFF_DUTY";
    }
    saveLocalStore(store);
    return ok([{ id: drv.id, name: drv.name }], 1);
  }

  if (/INSERT INTO shipment_legs/i.test(sql)) {
    const shipmentId = String(params[0] ?? "");
    const sequence = Number(params[1] ?? 1);
    const mode = String(params[2] ?? "ROAD").toUpperCase();
    const state = String(params[3] ?? "PLANNED").toUpperCase();
    const distanceKm = String(params[4] ?? "0");
    const costMinor = params[5] != null ? String(params[5]) : null;
    const currency = String(params[6] ?? "USD").toUpperCase();
    const loadType = String(params[7] ?? "FTL");
    const co2eKg = String(params[8] ?? "0");
    let metadata: Record<string, unknown> = {};
    if (typeof params[9] === "string") {
      try {
        metadata = JSON.parse(params[9]);
      } catch {
        metadata = {};
      }
    } else if (params[9] && typeof params[9] === "object") {
      metadata = params[9] as Record<string, unknown>;
    }
    const existing = seed.legs.find(
      (l) => l.shipment_id === shipmentId && l.sequence === sequence,
    );
    if (existing) {
      existing.mode = mode;
      existing.state = state;
      existing.distance_km = distanceKm;
      existing.cost_minor = costMinor;
      existing.currency = currency;
      existing.load_type = loadType;
      existing.co2e_kg = co2eKg;
      existing.metadata = metadata;
    } else {
      seed.legs.push({
        shipment_id: shipmentId,
        sequence,
        mode,
        state,
        distance_km: distanceKm,
        cost_minor: costMinor,
        currency,
        load_type: loadType,
        co2e_kg: co2eKg,
        metadata,
      });
    }
    saveLocalStore(store);
    return ok([{ shipment_id: shipmentId, sequence }], 1);
  }

  if (/INSERT INTO quotes/i.test(sql)) {
    const id = `qt-${randomUUID().slice(0, 8)}`;
    const shipmentId = String(params[0] ?? "");
    const carrierCode = String(params[1] ?? "AUTO").toUpperCase();
    const carrierName = String(params[2] ?? "Autonomous Carrier").trim();
    const state = String(params[3] ?? "RECEIVED").toUpperCase();
    const source = String(params[4] ?? "AUTONOMOUS_ENGINE");
    const amountMinor = String(params[5] ?? "0");
    const currency = String(params[6] ?? "USD").toUpperCase();
    const transitHours = String(params[7] ?? "24");
    const confidence = String(params[8] ?? "0.94");
    const score = String(params[9] ?? "0.90");
    let scoreBreakdown: {
      parts: Record<string, { weight: number; value: number; contribution: number }>;
    } = { parts: {} };
    if (typeof params[10] === "string") {
      try {
        scoreBreakdown = JSON.parse(params[10]);
      } catch {
        scoreBreakdown = { parts: {} };
      }
    } else if (params[10] && typeof params[10] === "object") {
      scoreBreakdown = params[10] as typeof scoreBreakdown;
    }
    const round = Number(params[11] ?? 1);
    const rec = {
      id,
      shipment_id: shipmentId,
      carrier_code: carrierCode,
      carrier_name: carrierName,
      state,
      source,
      amount_minor: amountMinor,
      currency,
      transit_hours: transitHours,
      confidence,
      raw_text: `${carrierName} ${currency} ${Math.round(Number(amountMinor) / 100)} (${transitHours}h)`,
      parsed_by: "autonomous-rate-engine",
      score,
      score_breakdown: scoreBreakdown,
      round,
    };
    seed.quotes.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id }], 1);
  }

  if (/INSERT INTO proposed_actions/i.test(sql)) {
    const id = `pa-${randomUUID().slice(0, 8)}`;
    const shipmentId = String(params[0] ?? "");
    const action = String(params[1] ?? "BOOK_CARRIER");
    const rationale = String(params[2] ?? "");
    const policyReason = String(params[3] ?? "Autonomous policy evaluation");
    const policyDecision = String(params[4] ?? "ALLOW");
    const state = String(params[5] ?? "EXECUTED");
    let actionParams: Record<string, unknown> = {};
    if (typeof params[6] === "string") {
      try {
        actionParams = JSON.parse(params[6]);
      } catch {
        actionParams = {};
      }
    } else if (params[6] && typeof params[6] === "object") {
      actionParams = params[6] as Record<string, unknown>;
    }
    const rec = {
      id,
      shipment_id: shipmentId,
      agent_run_id: null,
      action,
      rationale,
      policy_reason: policyReason,
      policy_decision: policyDecision,
      state,
      params: actionParams,
      created_at: new Date(),
    };
    seed.proposedActions.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id }], 1);
  }

  if (/INSERT INTO approvals/i.test(sql)) {
    const id = `apr-${randomUUID().slice(0, 8)}`;
    const shipmentId = String(params[0] ?? "");
    const proposedActionId = String(params[1] ?? "");
    const token = String(params[2] ?? randomUUID().replace(/-/g, ""));
    const summary = String(params[3] ?? "Carrier booking approval");
    const rationale = String(params[4] ?? "");
    const amountMinor = String(params[5] ?? "0");
    const currency = String(params[6] ?? "USD").toUpperCase();
    const now = new Date();
    const rec = {
      id,
      shipment_id: shipmentId,
      proposed_action_id: proposedActionId,
      token,
      state: "PENDING" as const,
      summary,
      rationale,
      amount_minor: amountMinor,
      currency,
      requested_at: now,
      expires_at: new Date(now.getTime() + 48 * 3_600_000),
      decided_by: null,
      decided_at: null,
    };
    seed.approvals.unshift(rec);
    saveLocalStore(store);
    return ok([{ id: rec.id, token: rec.token }], 1);
  }

  if (/UPDATE shipments\s+SET\s+state\s*=\s*\$1,\s*booking\s*=\s*\$2/i.test(sql)) {
    const nextState = String(params[0] ?? "BOOKED");
    const bookingRaw = params[1];
    const allocationRaw = params[2];
    const customerId = params[3] != null ? String(params[3]) : null;
    const sid = String(params[4] ?? "");
    const s = shipById(sid);
    if (!s) return ok([], 0);
    s.state = nextState;
    if (bookingRaw != null) {
      try {
        s.booking =
          typeof bookingRaw === "string"
            ? JSON.parse(bookingRaw)
            : (bookingRaw as Record<string, unknown>);
      } catch {
        // keep
      }
    }
    if (allocationRaw != null) {
      try {
        s.allocation =
          typeof allocationRaw === "string"
            ? JSON.parse(allocationRaw)
            : (allocationRaw as Record<string, unknown>);
      } catch {
        // keep
      }
    }
    if (customerId) s.customer_id = customerId;
    s.version += 1;
    s.updated_at = new Date();
    saveLocalStore(store);
    return ok([{ id: s.id, reference: s.reference, state: s.state }], 1);
  }

  if (/UPDATE orders SET state = \$1 WHERE id = \$2/i.test(sql)) {
    const state = String(params[0] ?? "VALIDATED");
    const oid = String(params[1] ?? "");
    const o = seed.orders.find((x) => x.id === oid);
    if (o) {
      o.state = state;
      saveLocalStore(store);
      return ok([{ id: o.id, state: o.state }], 1);
    }
    return ok([], 0);
  }

  if (/UPDATE inventory\s+SET reserved = reserved \+ \$1\s+WHERE warehouse = \$2 AND sku = \$3/i.test(sql)) {
    const qty = Number(params[0] ?? 0);
    const wh = String(params[1] ?? "");
    const sku = String(params[2] ?? "DEFAULT");
    const item = seed.inventory.find(
      (i) => i.warehouse.toUpperCase() === wh.toUpperCase() && i.sku.toUpperCase() === sku.toUpperCase(),
    );
    if (!item || item.available < qty) return ok([], 0);
    item.reserved += qty;
    item.available = Math.max(0, item.on_hand - item.reserved);
    saveLocalStore(store);
    return ok([{ warehouse: item.warehouse }], 1);
  }

  if (/INSERT INTO inventory_reservations/i.test(sql)) {
    return ok([{ id: `res-${Date.now()}` }], 1);
  }

  if (/UPDATE shipments\s+SET\s+state\s*=\s*\$1\s*,\s*allocation\s*=\s*\$2::jsonb\s*,\s*updated_at\s*=\s*now\(\)\s+WHERE\s+id\s*=\s*\$3/i.test(sql)) {
    const nextState = String(params[0] ?? "ALLOCATED");
    const rawAlloc = params[1];
    let alloc: Record<string, unknown> | null = null;
    try {
      alloc = typeof rawAlloc === "string" ? JSON.parse(rawAlloc) : (rawAlloc as Record<string, unknown>);
    } catch {
      alloc = null;
    }
    const sid = String(params[2] ?? "");
    const s = shipById(sid);
    if (!s) return ok([], 0);
    s.state = nextState;
    s.allocation = alloc;
    s.version += 1;
    s.updated_at = new Date();
    saveLocalStore(store);
    return ok([{ id: s.id, reference: s.reference, state: s.state }], 1);
  }

  if (/UPDATE shipments\s+SET\s+state\s*=\s*\$1\s*,\s*updated_at\s*=\s*now\(\)\s+WHERE\s+id\s*=\s*\$2/i.test(sql)) {
    const nextState = String(params[0] ?? "BOOKED");
    const sid = String(params[1] ?? "");
    const s = shipById(sid);
    if (!s) return ok([], 0);
    s.state = nextState;
    s.version += 1;
    s.updated_at = new Date();
    saveLocalStore(store);
    return ok([{ id: s.id, reference: s.reference, state: s.state }], 1);
  }

  if (/SELECT\s+state\s+FROM\s+shipments\s+WHERE\s+id\s*=\s*\$1/i.test(sql)) {
    const sid = String(params[0] ?? "");
    const s = shipById(sid);
    return ok(s ? [{ state: s.state }] : []);
  }

  if (/UPDATE\s+conveyances\s+SET\s+active\s*=\s*\$1\s+WHERE\s+id\s*=\s*\$2/i.test(sql)) {
    const active = Boolean(params[0]);
    const cid = String(params[1] ?? "");
    const c = seed.conveyances.find((x) => x.id === cid);
    if (!c) return ok([], 0);
    c.active = active;
    saveLocalStore(store);
    return ok([{ id: c.id, active: c.active }], 1);
  }

  // Fallback for unhandled queries
  return ok([]);
}

function createLocalClient(initialOrgId: string | null = null): PoolClient {
  let activeOrgId = initialOrgId;
  return {
    query: (async (
      textOrConfig: string | { text: string; values?: unknown[] },
      values?: unknown[],
    ) => {
      const text =
        typeof textOrConfig === "string" ? textOrConfig : textOrConfig.text;
      const params =
        typeof textOrConfig === "string" ? values : textOrConfig.values;
      if (/SELECT\s+set_config\s*\(\s*'app\.current_org'/i.test(text.trim())) {
        const nextOrg = String(params?.[0] ?? "").trim();
        activeOrgId = nextOrg || null;
        return {
          rows: [],
          rowCount: 0,
          command: "SELECT",
          oid: 0,
          fields: [],
        } as QueryResult<Record<string, unknown>>;
      }
      return localQuery(text, params, activeOrgId);
    }) as PoolClient["query"],
    release: () => {},
  } as unknown as PoolClient;
}

const PG_RETRY_COOLDOWN_MS = 60_000;

function isPgInCooldown(): boolean {
  return (
    typeof globalForPg.pgUnavailableUntil === "number" &&
    Date.now() < globalForPg.pgUnavailableUntil
  );
}

function markPgUnavailable(): void {
  globalForPg.pgUnavailableUntil = Date.now() + PG_RETRY_COOLDOWN_MS;
}

function clearPgCooldown(): void {
  globalForPg.pgUnavailableUntil = undefined;
}

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());

function resolvePgSslOption(connectionString: string): boolean | { rejectUnauthorized: boolean } | undefined {
  const explicit = process.env.PG_SSL?.trim().toLowerCase();
  if (explicit === "false" || explicit === "0" || explicit === "disable") return false;
  if (explicit === "true" || explicit === "1" || explicit === "require") {
    return { rejectUnauthorized: false };
  }
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode === "disable") return false;
    if (sslMode === "verify-full" || sslMode === "verify-ca") return undefined;
    if (sslMode && sslMode !== "prefer") return { rejectUnauthorized: false };
    const host = (parsed.hostname || "").toLowerCase();
    const isLocal =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "postgres";
    if (!isLocal) {
      return { rejectUnauthorized: false };
    }
  } catch {
    // Fallback to pg default
  }
  return undefined;
}

function normalizePgConnectionString(
  connectionString: string,
  ssl: boolean | { rejectUnauthorized: boolean } | undefined,
): string {
  if (ssl === undefined) return connectionString;
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode && sslMode !== "verify-full" && sslMode !== "verify-ca") {
      // pg-connection-string overrides Pool's `ssl` option when sslmode=require is present.
      parsed.searchParams.delete("sslmode");
      return parsed.toString();
    }
  } catch {
    // Keep original connection string
  }
  return connectionString;
}

let realPool: Pool | null = null;
if (hasDatabaseUrl) {
  try {
    const rawConnStr = process.env.DATABASE_URL!.trim();
    const ssl = resolvePgSslOption(rawConnStr);
    const connStr = normalizePgConnectionString(rawConnStr, ssl);
    realPool =
      globalForPg.logisticsPool ??
      new Pool({
        connectionString: connStr,
        ...(ssl !== undefined ? { ssl } : {}),
        max: (() => {
          const parsed = Number.parseInt(process.env.PG_POOL_MAX ?? "", 10);
          if (Number.isFinite(parsed) && parsed > 0) return Math.min(100, parsed);
          if (/pooler\.supabase\.com/i.test(connStr)) return 4;
          return process.env.VERCEL ? 10 : 25;
        })(),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: (() => {
          const parsed = Number.parseInt(process.env.PG_CONNECT_TIMEOUT_MS ?? "", 10);
          if (Number.isFinite(parsed) && parsed > 0) return parsed;
          return 15_000;
        })(),
      });
    if (process.env.NODE_ENV !== "production") {
      globalForPg.logisticsPool = realPool;
    }
  } catch {
    realPool = null;
  }
}

export const pool = {
  connect: async (): Promise<PoolClient> => {
    if (!realPool || isPgInCooldown()) return createLocalClient(null);
    try {
      const client = await realPool.connect();
      clearPgCooldown();
      return client;
    } catch (err) {
      if (isConnectionError(err)) {
        markPgUnavailable();
        return createLocalClient(null);
      }
      throw err;
    }
  },
  query: async (
    textOrConfig: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ) => {
    const text =
      typeof textOrConfig === "string" ? textOrConfig : textOrConfig.text;
    const params =
      typeof textOrConfig === "string" ? values : textOrConfig.values;
    if (!realPool || isPgInCooldown()) return localQuery(text, params, null);
    try {
      const res = await realPool.query(textOrConfig as string, values);
      clearPgCooldown();
      return res;
    } catch (err) {
      if (isConnectionError(err)) {
        markPgUnavailable();
        return localQuery(text, params, null);
      }
      throw err;
    }
  },
} as unknown as Pool;

// The role application queries run as. It owns nothing and has no BYPASSRLS,
// which is the only reason migration 016's policies apply at all — the
// connection role is a superuser, and superusers ignore row level security
// entirely. See migrations/017_app_role.sql.
const APP_ROLE = "logistics_app";

function isConnectionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string })?.code;
  if (
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET"
  ) {
    return true;
  }
  if (err instanceof AggregateError) {
    return true;
  }
  const cause = (err as { cause?: unknown }).cause;
  return cause ? isConnectionError(cause) : false;
}

/**
 * Run a callback on a connection pinned to one organisation using
 * transaction-local SET LOCAL ROLE + set_config(..., true).
 *
 * Transaction-local scoping is safe under modern connection poolers
 * (PgBouncer / Cloud SQL / Neon transaction pooling) because the tenant
 * context automatically vanishes at COMMIT/ROLLBACK, and we also reset
 * on pool release as defense-in-depth.
 *
 * Passing null for orgId is fail-closed: every tenant-scoped table returns
 * zero rows and blocks mutations.
 */
let warnedMissingAppRole = false;

/**
 * Run idempotent DDL statements as the main pool connection owner (outside
 * `logistics_app`) when PostgreSQL is active. Safe no-op in local store mode.
 */
export async function runSchemaCompatDdl(
  statements: readonly string[],
): Promise<void> {
  if (!realPool || isPgInCooldown()) return;
  let client: PoolClient;
  try {
    client = await realPool.connect();
    clearPgCooldown();
  } catch (err) {
    if (isConnectionError(err)) {
      markPgUnavailable();
      return;
    }
    throw err;
  }
  try {
    for (const stmt of statements) {
      try {
        await client.query(stmt);
      } catch (err) {
        const code = (err as { code?: string })?.code;
        // Ignore duplicate/already-exists or insufficient-privilege on locked roles
        if (code !== "42501" && code !== "42P07" && code !== "42701") {
          console.warn("db: schema compat statement skipped:", code ?? err);
        }
      }
    }
  } finally {
    client.release();
  }
}

function isTransientPoolLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: string })?.code;
  const msg = (err as { message?: string })?.message ?? "";
  return (
    code === "53300" ||
    msg.includes("EMAXCONNSESSION") ||
    msg.includes("max clients reached")
  );
}

async function connectWithPoolRetry(pool: Pool): Promise<PoolClient> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await pool.connect();
    } catch (err) {
      lastErr = err;
      if (!isTransientPoolLimitError(err) || attempt === 2) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function withScope<T>(
  orgId: string | null,
  fn: (client: PoolClient) => Promise<T>,
  options: { systemContext?: boolean } = {},
): Promise<T> {
  if (!realPool || isPgInCooldown()) {
    return fn(createLocalClient(orgId));
  }

  let client: PoolClient;
  try {
    client = await connectWithPoolRetry(realPool);
    clearPgCooldown();
  } catch (err) {
    if (isConnectionError(err)) {
      markPgUnavailable();
      return fn(createLocalClient(orgId));
    }
    throw err;
  }
  try {
    await client.query("BEGIN");
    await client.query("SAVEPOINT sp_app_role");
    try {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      await client.query("RELEASE SAVEPOINT sp_app_role");
    } catch (roleErr) {
      const code = (roleErr as { code?: string })?.code;
      if (code === "42704" || code === "28000" || code === "42501") {
        await client.query("ROLLBACK TO SAVEPOINT sp_app_role");
        await client.query("RELEASE SAVEPOINT sp_app_role");
        if (!warnedMissingAppRole) {
          warnedMissingAppRole = true;
          console.warn(
            `db: role "${APP_ROLE}" unavailable (${code}); continuing with session connection role.`,
          );
        }
      } else {
        throw roleErr;
      }
    }
    await client.query("SELECT set_config('app.current_org', $1, true)", [
      orgId ?? "",
    ]);
    await client.query("SELECT set_config('app.system', $1, true)", [
      options.systemContext ? "on" : "",
    ]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Connection error during rollback will retire the connection below
    }
    throw error;
  } finally {
    // Defense-in-depth: also reset session state before returning to the pool.
    try {
      await client.query(
        "RESET ROLE; SELECT set_config('app.current_org', '', false), set_config('app.system', '', false)",
      );
      client.release();
    } catch (err) {
      client.release(err as Error);
    }
  }
}

const orgScopeStorage = new AsyncLocalStorage<string | null>();

export function runWithOrgScope<T>(
  orgId: string | null,
  fn: () => Promise<T>,
): Promise<T> {
  return orgScopeStorage.run(orgId, fn);
}

export function getCurrentScopedOrgId(): string | null {
  return orgScopeStorage.getStore() ?? null;
}

async function resolveCurrentOrgId(): Promise<string | null> {
  const scoped = orgScopeStorage.getStore();
  if (scoped !== undefined) return scoped;
  try {
    const { currentUser } = await import("./auth");
    const user = await currentUser();
    return user?.orgId ?? null;
  } catch {
    return null;
  }
}

/**
 * The query every page and action uses. Scoped to the signed-in user's
 * organisation automatically, so no caller has to remember — and a caller with
 * no session gets an empty result rather than someone else's data.
 */
export async function query<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const orgId = await resolveCurrentOrgId();
  return withScope(orgId, async (client) => {
    const result = await client.query(text, params);
    return result.rows as T[];
  });
}

/**
 * `query` for a caller that already knows its organisation.
 *
 * The org must come from a verified server-side session or credential.
 */
export async function queryAs<T = Record<string, unknown>>(
  orgId: string,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (!orgId?.trim()) {
    throw new Error("queryAs requires a verified workspace orgId.");
  }
  return withScope(orgId, async (client) => {
    const result = await client.query(text, params);
    return result.rows as T[];
  });
}

/**
 * A multi-statement transaction, scoped with transaction-local RLS.
 * In local JSON fallback mode, snapshots the store before execution and
 * atomically restores it if any statement inside the transaction throws.
 */
export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const orgId = await resolveCurrentOrgId();
  if (!realPool || isPgInCooldown()) {
    const snapshot = JSON.stringify(getLocalStore());
    try {
      return await fn(createLocalClient(orgId));
    } catch (err) {
      try {
        const restored = reviveLocalStore(JSON.parse(snapshot));
        saveLocalStore(restored);
      } catch {
        // Best-effort restore if serialization fails
      }
      throw err;
    }
  }
  return withScope(orgId, fn);
}

/**
 * For `users`, `sessions`, `organisations`, `password_resets`, and connector
 * API-key authentication — identity lookups that happen before an org is known.
 */
export async function identityQuery<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return withScope(null, async (client) => {
    const result = await client.query(text, params);
    return result.rows as T[];
  });
}

/**
 * System-scoped pre-auth lookup for RLS-forced token tables (e.g. `team_invitations`)
 * before a workspace organisation ID is resolved. Sets `app.system = 'on'` strictly
 * for the duration of the transaction.
 */
export async function systemIdentityQuery<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  return withScope(
    null,
    async (client) => {
      const result = await client.query(text, params);
      return result.rows as T[];
    },
    { systemContext: true },
  );
}

/** True when queries are currently executing against the local fallback store rather than PostgreSQL. */
export function isUsingLocalStore(): boolean {
  return !realPool || isPgInCooldown();
}

/** Checks whether a stateless fallback session token was revoked or belongs to a deactivated user/org in this local store. */
export function isLocalSessionRevoked(
  token: string,
  userId: string,
  issuedAtMs: number,
): boolean {
  const store = getLocalStore();
  if (store.revokedSessionTokens.includes(token)) {
    return true;
  }
  const revokedAt = store.revokedBeforeByUser[userId];
  if (typeof revokedAt === "number" && issuedAtMs <= revokedAt) {
    return true;
  }
  const existingUser = store.users.find((u) => u.id === userId);
  if (existingUser) {
    if (!existingUser.active) return true;
    const existingOrg = store.orgs.find((o) => o.id === existingUser.org_id);
    if (!existingOrg || !existingOrg.active) return true;
  }
  return false;
}

/**
 * Hydrates verified workspace/user/session identity into the current serverless
 * container's local store when PostgreSQL is unavailable and a verified signed
 * session token or encrypted continuity record arrived from another container.
 */
export function hydrateLocalIdentitySnapshot(input: {
  orgId: string;
  orgName: string;
  userId: string;
  email: string;
  name: string | null;
  role: string;
  departments: string[];
  branchCodes: string[];
  passwordHash?: string;
  sessionToken?: string;
  expiresAt?: Date;
}): void {
  const store = getLocalStore();
  let changed = false;

  if (!store.orgs.some((o) => o.id === input.orgId)) {
    const baseSlug =
      input.orgName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "org";
    store.orgs.push({
      id: input.orgId,
      name: input.orgName,
      slug: `${baseSlug}-${input.orgId.slice(0, 6)}`,
      active: true,
      created_at: new Date(),
      webhook_token: randomBytes(18).toString("hex"),
      intake_api_key_hash: null,
      intake_api_key_prefix: null,
      whatsapp_phone_number_id: null,
      whatsapp_verify_token: null,
      whatsapp_app_secret_sealed: null,
      telegram_webhook_secret_hash: null,
    });
    changed = true;
  }

  if (!store.dataByOrg[input.orgId]) {
    store.dataByOrg[input.orgId] = createEmptyOperationalState();
    changed = true;
  }

  const normalizedEmail = input.email.trim().toLowerCase();
  const existingUser = store.users.find(
    (u) => u.id === input.userId || u.email.toLowerCase() === normalizedEmail,
  );
  if (!existingUser) {
    store.users.push({
      id: input.userId,
      org_id: input.orgId,
      email: normalizedEmail,
      password_hash: input.passwordHash ?? "",
      role: input.role,
      name: input.name,
      active: true,
      departments: input.departments,
      branch_codes: input.branchCodes,
      last_login_at: new Date(),
      created_at: new Date(),
    });
    changed = true;
  } else if (input.passwordHash && !existingUser.password_hash) {
    existingUser.password_hash = input.passwordHash;
    changed = true;
  }

  if (
    input.sessionToken &&
    input.expiresAt &&
    !store.sessions.some((s) => s.token === input.sessionToken)
  ) {
    store.sessions.push({
      token: input.sessionToken,
      user_id: input.userId,
      expires_at: input.expiresAt,
      ip_address: null,
      user_agent: null,
    });
    changed = true;
  }

  if (changed) {
    saveLocalStore(store);
  }
}

/** Test-only helper to inspect or reset local fallback state in automated security tests. */
export function resetLocalStoreForTests(): void {
  globalForPg.logisticsLocalStore = {
    orgs: [],
    users: [],
    sessions: [],
    resets: [],
    invitations: [],
    platformSupportTickets: [],
    tacticsByOrg: {},
    configsByOrg: {},
    thirdPartyClientsByOrg: {},
    internationalFreightByOrg: {},
    rateLimits: [],
    webhookDeliveries: [],
    platformAuthEvents: [],
    revokedSessionTokens: [],
    revokedBeforeByUser: {},
    dataByOrg: {},
    pendingLegacyData: null,
  };
  saveLocalStore(globalForPg.logisticsLocalStore);
}

/**
 * Cleanly removes an ephemeral simulation tenant (strictly guarded to orgs whose
 * slug begins with `sim-sandbox-`) so live workspaces are never touched or polluted.
 */
export async function purgeSimulationOrg(orgId: string): Promise<void> {
  if (!orgId) return;
  if (!realPool || isPgInCooldown()) {
    const store = getLocalStore();
    const org = store.orgs.find((o) => o.id === orgId);
    if (org && !org.slug.startsWith("sim-sandbox-")) {
      return;
    }
    const userIds = new Set(
      store.users.filter((u) => u.org_id === orgId).map((u) => u.id),
    );
    store.orgs = store.orgs.filter((o) => o.id !== orgId);
    store.users = store.users.filter((u) => u.org_id !== orgId);
    store.sessions = store.sessions.filter((s) => !userIds.has(s.user_id));
    store.resets = store.resets.filter((r) => !userIds.has(r.user_id));
    store.invitations = store.invitations.filter((i) => i.org_id !== orgId);
    store.webhookDeliveries = store.webhookDeliveries.filter(
      (d) => d.org_id !== orgId,
    );
    store.rateLimits = store.rateLimits.filter((r) => r.org_id !== orgId);
    delete store.dataByOrg[orgId];
    delete store.tacticsByOrg[orgId];
    delete store.configsByOrg[orgId];
    delete store.thirdPartyClientsByOrg[orgId];
    delete store.internationalFreightByOrg[orgId];
    saveLocalStore(store);
    return;
  }

  try {
    const check = await realPool.query<{ slug: string }>(
      `SELECT slug FROM organisations WHERE id = $1 LIMIT 1`,
      [orgId],
    );
    const slug = check.rows[0]?.slug ?? "";
    if (!slug.startsWith("sim-sandbox-")) return;
    await realPool.query(`DELETE FROM organisations WHERE id = $1`, [orgId]);
  } catch {
    // Ignore cleanup errors on restricted schemas
  }
}

export interface CrossTenantOrgSnapshot {
  id: string;
  name: string;
  slug: string;
  active: boolean;
  isSandbox: boolean;
  createdAt: string | null;
  memberCount: number;
  shipmentCount: number;
  connectorCount: number;
  openExceptionCount: number;
  failedWorkItemCount: number;
  failedAgentRunCount: number;
  failedIntegrationEventCount: number;
}

export interface CrossTenantUserSnapshot {
  id: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  isSandbox: boolean;
  email: string;
  name: string | null;
  role: string;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface CrossTenantFailureSnapshot {
  id: string;
  source: "AUTH" | "INTEGRATION" | "QUEUE" | "AI_AGENT" | "EXCEPTION";
  orgId: string | null;
  orgName: string | null;
  orgSlug: string | null;
  isSandbox: boolean;
  title: string;
  detail: string;
  actorOrEntity: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  occurredAt: string;
}

export interface CrossTenantPlatformSnapshot {
  storageMode: "postgres" | "local";
  generatedAt: string;
  activeSessionCount: number;
  orgs: CrossTenantOrgSnapshot[];
  users: CrossTenantUserSnapshot[];
  failures: CrossTenantFailureSnapshot[];
  health: {
    totalAgentRuns: number;
    failedAgentRuns: number;
    avgAgentLatencyMs: number;
    totalIntegrationEvents: number;
    failedIntegrationEvents: number;
    avgIntegrationLatencyMs: number;
    activeConnectors: number;
    openExceptions: number;
    deadWorkItems: number;
    pendingOrRunningWorkItems: number;
    failedLoginCount: number;
    supportTicketCount: number;
  };
}

let platformEventsDdlDone = false;

export async function recordPlatformAuthEvent(input: {
  action: string;
  actor: string;
  detail?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  const actor = input.actor.trim().slice(0, 200) || "unknown";
  const action = input.action.trim().slice(0, 80) || "LOGIN_FAILED";
  const detail = input.detail ? input.detail.slice(0, 300) : null;
  const ipAddress = input.ip ? input.ip.slice(0, 80) : null;
  const userAgent = input.userAgent ? input.userAgent.slice(0, 300) : null;

  if (!realPool || isPgInCooldown()) {
    const store = getLocalStore();
    if (!Array.isArray(store.platformAuthEvents)) {
      store.platformAuthEvents = [];
    }
    store.platformAuthEvents.unshift({
      id: randomUUID(),
      action,
      actor,
      detail,
      ip_address: ipAddress,
      user_agent: userAgent,
      created_at: new Date(),
    });
    if (store.platformAuthEvents.length > 500) {
      store.platformAuthEvents = store.platformAuthEvents.slice(0, 500);
    }
    saveLocalStore(store);
    return;
  }

  try {
    if (!platformEventsDdlDone) {
      await realPool.query(`
        CREATE TABLE IF NOT EXISTS platform_audit_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          action TEXT NOT NULL,
          actor TEXT NOT NULL,
          detail TEXT,
          ip_address TEXT,
          user_agent TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `);
      platformEventsDdlDone = true;
    }
    await realPool.query(
      `INSERT INTO platform_audit_events (action, actor, detail, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5)`,
      [action, actor, detail, ipAddress, userAgent],
    );
  } catch (err) {
    if (isConnectionError(err)) {
      markPgUnavailable();
      const store = getLocalStore();
      if (!Array.isArray(store.platformAuthEvents)) {
        store.platformAuthEvents = [];
      }
      store.platformAuthEvents.unshift({
        id: randomUUID(),
        action,
        actor,
        detail,
        ip_address: ipAddress,
        user_agent: userAgent,
        created_at: new Date(),
      });
      saveLocalStore(store);
    }
  }
}

function readLocalCrossTenantSnapshot(): CrossTenantPlatformSnapshot {
  const store = getLocalStore();
  const now = Date.now();
  const orgById = new Map<string, LocalOrg>();
  for (const o of store.orgs) {
    orgById.set(o.id, o);
  }

  const usersByOrg = new Map<string, LocalUser[]>();
  for (const u of store.users) {
    const arr = usersByOrg.get(u.org_id) ?? [];
    arr.push(u);
    usersByOrg.set(u.org_id, arr);
  }

  const failures: CrossTenantFailureSnapshot[] = [];
  let totalAgentRuns = 0;
  let failedAgentRuns = 0;
  let totalAgentLatency = 0;
  let totalIntegrationEvents = 0;
  let failedIntegrationEvents = 0;
  let totalIntegrationLatency = 0;
  let activeConnectors = 0;
  let openExceptions = 0;
  let deadWorkItems = 0;
  let pendingOrRunningWorkItems = 0;
  let failedLoginCount = 0;

  for (const ev of store.platformAuthEvents ?? []) {
    if (ev.action === "LOGIN_FAILED") {
      failedLoginCount += 1;
    }
    failures.push({
      id: `auth-${ev.id}`,
      source: "AUTH",
      orgId: null,
      orgName: null,
      orgSlug: null,
      isSandbox: false,
      title: `Authentication failure (${ev.action})`,
      detail: ev.detail || "Invalid credentials or blocked sign-in attempt.",
      actorOrEntity: ev.actor,
      severity: "HIGH",
      occurredAt: ev.created_at.toISOString(),
    });
  }

  const orgs: CrossTenantOrgSnapshot[] = store.orgs.map((org) => {
    const isSandbox = org.slug.startsWith("sim-sandbox-");
    const members = usersByOrg.get(org.id) ?? [];
    const bucket = store.dataByOrg[org.id];

    const earliestUserTime = members.reduce<number | null>((acc, m) => {
      const ts = m.created_at ? m.created_at.getTime() : null;
      if (ts == null) return acc;
      return acc == null || ts < acc ? ts : acc;
    }, null);
    const createdAtIso = org.created_at
      ? org.created_at.toISOString()
      : earliestUserTime != null
        ? new Date(earliestUserTime).toISOString()
        : null;

    if (!bucket) {
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        active: org.active,
        isSandbox,
        createdAt: createdAtIso,
        memberCount: members.length,
        shipmentCount: 0,
        connectorCount: 0,
        openExceptionCount: 0,
        failedWorkItemCount: 0,
        failedAgentRunCount: 0,
        failedIntegrationEventCount: 0,
      };
    }

    const orgOpenExceptions = bucket.exceptions.filter((e) => e.state !== "RESOLVED");
    const orgDeadOrErrorWork = bucket.workItems.filter(
      (w) => w.state === "DEAD" || (Boolean(w.last_error) && w.state !== "DONE"),
    );
    const orgPendingWork = bucket.workItems.filter(
      (w) => w.state === "PENDING" || w.state === "RUNNING",
    );
    const orgFailedRuns = bucket.agentRuns.filter((r) => r.status !== "OK");
    const orgFailedEvents = bucket.integrationEvents.filter((e) => {
      const st = String(e.status);
      return st === "FAILED" || st === "ERROR" || Boolean(e.error);
    });
    const orgActiveConnectors = bucket.integrationConnectors.filter(
      (c) => c.status === "ACTIVE",
    );

    totalAgentRuns += bucket.agentRuns.length;
    failedAgentRuns += orgFailedRuns.length;
    for (const r of bucket.agentRuns) {
      totalAgentLatency += Number(r.latency_ms ?? 0);
    }

    totalIntegrationEvents += bucket.integrationEvents.length;
    failedIntegrationEvents += orgFailedEvents.length;
    for (const e of bucket.integrationEvents) {
      totalIntegrationLatency += Number(e.latency_ms ?? 0);
    }

    activeConnectors += orgActiveConnectors.length;
    openExceptions += orgOpenExceptions.length;
    deadWorkItems += bucket.workItems.filter((w) => w.state === "DEAD").length;
    pendingOrRunningWorkItems += orgPendingWork.length;

    for (const ev of orgFailedEvents) {
      failures.push({
        id: `int-${org.id}-${ev.id}`,
        source: "INTEGRATION",
        orgId: org.id,
        orgName: org.name,
        orgSlug: org.slug,
        isSandbox,
        title: `${ev.connector_name || "Connector"} ${ev.direction} ${ev.status}`,
        detail: ev.error || ev.summary || "Integration event failed during processing.",
        actorOrEntity: ev.shipment_ref || ev.order_ref || ev.external_ref || ev.connector_name,
        severity: String(ev.status) === "ERROR" ? "CRITICAL" : "HIGH",
        occurredAt: ev.created_at.toISOString(),
      });
    }

    for (const wi of orgDeadOrErrorWork) {
      failures.push({
        id: `work-${org.id}-${wi.id}`,
        source: "QUEUE",
        orgId: org.id,
        orgName: org.name,
        orgSlug: org.slug,
        isSandbox,
        title: `Work item ${wi.kind} (${wi.state})`,
        detail: wi.last_error || `Failed after ${wi.attempts} attempt(s).`,
        actorOrEntity: wi.kind,
        severity: wi.state === "DEAD" ? "CRITICAL" : "MEDIUM",
        occurredAt: wi.updated_at.toISOString(),
      });
    }

    for (const run of orgFailedRuns) {
      failures.push({
        id: `ai-${org.id}-${run.id}`,
        source: "AI_AGENT",
        orgId: org.id,
        orgName: org.name,
        orgSlug: org.slug,
        isSandbox,
        title: `Agent ${run.agent} · ${run.job} (${run.status})`,
        detail:
          typeof run.response?.text === "string" && run.response.text.trim()
            ? run.response.text.slice(0, 220)
            : `Model ${run.model} finished with status ${run.status}.`,
        actorOrEntity: run.model || run.agent,
        severity: "HIGH",
        occurredAt: run.created_at.toISOString(),
      });
    }

    for (const exc of orgOpenExceptions) {
      const detailObj = exc.detail ?? {};
      const msg =
        typeof detailObj.message === "string"
          ? detailObj.message
          : typeof detailObj.reason === "string"
            ? detailObj.reason
            : `Detected by ${exc.detected_by}`;
      failures.push({
        id: `exc-${org.id}-${exc.id}`,
        source: "EXCEPTION",
        orgId: org.id,
        orgName: org.name,
        orgSlug: org.slug,
        isSandbox,
        title: `${exc.kind} exception (${exc.state})`,
        detail: msg,
        actorOrEntity: exc.detected_by,
        severity: exc.severity,
        occurredAt: exc.created_at.toISOString(),
      });
    }

    for (const aud of bucket.auditLogs) {
      if (aud.action === "LOGIN_FAILED" || /FAILED|ERROR/i.test(aud.action)) {
        if (aud.action === "LOGIN_FAILED") failedLoginCount += 1;
        failures.push({
          id: `aud-${org.id}-${aud.id}`,
          source: "AUTH",
          orgId: org.id,
          orgName: org.name,
          orgSlug: org.slug,
          isSandbox,
          title: `Audit event: ${aud.action}`,
          detail: aud.entity_type ? `Entity: ${aud.entity_type}` : "Recorded in tenant audit trail.",
          actorOrEntity: aud.actor,
          severity: aud.action === "LOGIN_FAILED" ? "HIGH" : "MEDIUM",
          occurredAt: aud.created_at.toISOString(),
        });
      }
    }

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      active: org.active,
      isSandbox,
      createdAt: createdAtIso,
      memberCount: members.length,
      shipmentCount: bucket.shipments.length,
      connectorCount: bucket.integrationConnectors.length,
      openExceptionCount: orgOpenExceptions.length,
      failedWorkItemCount: orgDeadOrErrorWork.length,
      failedAgentRunCount: orgFailedRuns.length,
      failedIntegrationEventCount: orgFailedEvents.length,
    };
  });

  const users: CrossTenantUserSnapshot[] = store.users
    .map((u) => {
      const org = orgById.get(u.org_id);
      const slug = org?.slug ?? "";
      return {
        id: u.id,
        orgId: u.org_id,
        orgName: org?.name ?? "Unknown Workspace",
        orgSlug: slug,
        isSandbox: slug.startsWith("sim-sandbox-"),
        email: u.email,
        name: u.name,
        role: u.role,
        active: u.active,
        createdAt: (u.created_at ?? new Date()).toISOString(),
        lastLoginAt: u.last_login_at ? u.last_login_at.toISOString() : null,
      };
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  orgs.sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return tb - ta;
  });

  failures.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  return {
    storageMode: "local",
    generatedAt: new Date(now).toISOString(),
    activeSessionCount: store.sessions.filter((s) => s.expires_at.getTime() > now).length,
    orgs,
    users,
    failures: failures.slice(0, 200),
    health: {
      totalAgentRuns,
      failedAgentRuns,
      avgAgentLatencyMs:
        totalAgentRuns > 0 ? Math.round(totalAgentLatency / totalAgentRuns) : 0,
      totalIntegrationEvents,
      failedIntegrationEvents,
      avgIntegrationLatencyMs:
        totalIntegrationEvents > 0
          ? Math.round(totalIntegrationLatency / totalIntegrationEvents)
          : 0,
      activeConnectors,
      openExceptions,
      deadWorkItems,
      pendingOrRunningWorkItems,
      failedLoginCount,
      supportTicketCount: store.platformSupportTickets.length,
    },
  };
}

/**
 * Reads cross-tenant operational metadata for the Platform Owner Console (/platform-admin).
 * Caller MUST already have verified evaluatePlatformAdminAccess(user).allowed.
 * Never returns credential secrets, password hashes, API keys, or session tokens.
 */
export async function readCrossTenantPlatformSnapshot(): Promise<CrossTenantPlatformSnapshot> {
  if (!realPool || isPgInCooldown()) {
    return readLocalCrossTenantSnapshot();
  }

  let client: PoolClient;
  try {
    client = await realPool.connect();
    clearPgCooldown();
  } catch (err) {
    if (isConnectionError(err)) {
      markPgUnavailable();
      return readLocalCrossTenantSnapshot();
    }
    throw err;
  }

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.system', 'on', true)");

    const safeOptionalQuery = async <R extends Record<string, unknown>>(
      spName: string,
      sql: string,
      fallback: R[] = [],
    ): Promise<{ rows: R[] }> => {
      await client.query(`SAVEPOINT ${spName}`);
      try {
        const res = await client.query<R>(sql);
        await client.query(`RELEASE SAVEPOINT ${spName}`);
        return { rows: res.rows };
      } catch {
        await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        await client.query(`RELEASE SAVEPOINT ${spName}`);
        return { rows: fallback };
      }
    };

    const orgsRes = await client.query<{
      id: string;
      name: string;
      slug: string;
      active: boolean;
      created_at: Date;
    }>(`SELECT id, name, slug, active, created_at FROM organisations ORDER BY created_at DESC LIMIT 500`);

    const usersRes = await client.query<{
      id: string;
      org_id: string;
      org_name: string;
      org_slug: string;
      email: string;
      name: string | null;
      role: string;
      active: boolean;
      created_at: Date;
      last_login_at: Date | null;
    }>(
      `SELECT u.id, u.org_id, o.name AS org_name, o.slug AS org_slug,
              u.email, u.name, u.role, u.active, u.created_at, u.last_login_at
         FROM users u
         JOIN organisations o ON o.id = u.org_id
        ORDER BY u.created_at DESC
        LIMIT 500`,
    );

    const sessionCountRes = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM sessions WHERE expires_at > now()`,
    );

    const shipCountsRes = await client.query<{ org_id: string; n: string }>(
      `SELECT org_id, count(*)::text AS n FROM shipments GROUP BY org_id`,
    );

    const excCountsRes = await client.query<{ org_id: string; n: string }>(
      `SELECT org_id, count(*)::text AS n FROM exceptions WHERE state <> 'RESOLVED' GROUP BY org_id`,
    );

    const workCountsRes = await client.query<{ org_id: string; dead_n: string; pending_n: string }>(
      `SELECT org_id,
              count(*) FILTER (WHERE state = 'DEAD')::text AS dead_n,
              count(*) FILTER (WHERE state IN ('PENDING', 'RUNNING'))::text AS pending_n
         FROM work_items
        GROUP BY org_id`,
    );

    const agentStatsRes = await client.query<{
      org_id: string;
      total_n: string;
      fail_n: string;
      avg_ms: string | null;
    }>(
      `SELECT org_id,
              count(*)::text AS total_n,
              count(*) FILTER (WHERE status <> 'OK')::text AS fail_n,
              round(avg(latency_ms))::text AS avg_ms
         FROM agent_runs
        GROUP BY org_id`,
    );

    const connectorStatsRes = await safeOptionalQuery<{
      org_id: string;
      total_n: string;
      active_n: string;
    }>(
      "sp_conn_stats",
      `SELECT org_id,
              count(*)::text AS total_n,
              count(*) FILTER (WHERE status = 'ACTIVE')::text AS active_n
         FROM integration_connectors
        GROUP BY org_id`,
    );

    const eventStatsRes = await safeOptionalQuery<{
      org_id: string;
      total_n: string;
      fail_n: string;
      avg_ms: string | null;
    }>(
      "sp_event_stats",
      `SELECT org_id,
              count(*)::text AS total_n,
              count(*) FILTER (WHERE status IN ('FAILED', 'ERROR') OR error IS NOT NULL)::text AS fail_n,
              round(avg(latency_ms))::text AS avg_ms
         FROM integration_events
        GROUP BY org_id`,
    );

    const authFailRes = await safeOptionalQuery<{
      id: string;
      action: string;
      actor: string;
      detail: string | null;
      created_at: Date;
    }>(
      "sp_auth_fail",
      `SELECT id::text, action, actor, detail, created_at
         FROM platform_audit_events
        ORDER BY created_at DESC
        LIMIT 80`,
    );

    const failedIntRes = await safeOptionalQuery<{
      id: string;
      org_id: string;
      connector_name: string;
      direction: string;
      status: string;
      error: string | null;
      summary: string;
      shipment_ref: string | null;
      order_ref: string | null;
      created_at: Date;
    }>(
      "sp_failed_int",
      `SELECT id, org_id, connector_name, direction, status, error, summary,
              shipment_ref, order_ref, created_at
         FROM integration_events
        WHERE status IN ('FAILED', 'ERROR') OR error IS NOT NULL
        ORDER BY created_at DESC
        LIMIT 60`,
    );

    const deadWorkRes = await client.query<{
      id: string;
      org_id: string;
      kind: string;
      state: string;
      attempts: number;
      last_error: string | null;
      updated_at: Date;
    }>(
      `SELECT id::text, org_id, kind, state, attempts, last_error, updated_at
         FROM work_items
        WHERE state = 'DEAD' OR (last_error IS NOT NULL AND state <> 'DONE')
        ORDER BY updated_at DESC
        LIMIT 60`,
    );

    const failedAgentRes = await client.query<{
      id: string;
      org_id: string;
      agent: string;
      job: string;
      model: string;
      status: string;
      error: string | null;
      created_at: Date;
    }>(
      `SELECT id::text, org_id, agent, job, model, status, error, created_at
         FROM agent_runs
        WHERE status <> 'OK'
        ORDER BY created_at DESC
        LIMIT 60`,
    );

    const openExcRes = await client.query<{
      id: string;
      org_id: string;
      kind: string;
      severity: string;
      detected_by: string;
      state: string;
      detail: Record<string, unknown> | null;
      created_at: Date;
    }>(
      `SELECT id::text, org_id, kind, severity, detected_by, state, detail, created_at
         FROM exceptions
        WHERE state <> 'RESOLVED'
        ORDER BY created_at DESC
        LIMIT 60`,
    );

    const supportCountRes = await safeOptionalQuery<{ n: string }>(
      "sp_support_cnt",
      `SELECT count(*)::text AS n FROM platform_support_tickets`,
      [{ n: "0" }],
    );

    await client.query("COMMIT");

    const orgMeta = new Map(orgsRes.rows.map((o) => [o.id, o]));
    const memberCountMap = new Map<string, number>();
    for (const u of usersRes.rows) {
      memberCountMap.set(u.org_id, (memberCountMap.get(u.org_id) ?? 0) + 1);
    }
    const shipCountMap = new Map(shipCountsRes.rows.map((r) => [r.org_id, Number(r.n)]));
    const excCountMap = new Map(excCountsRes.rows.map((r) => [r.org_id, Number(r.n)]));
    const deadWorkMap = new Map(workCountsRes.rows.map((r) => [r.org_id, Number(r.dead_n)]));
    const connCountMap = new Map(
      connectorStatsRes.rows.map((r) => [r.org_id, Number(r.total_n)]),
    );
    const failRunMap = new Map(agentStatsRes.rows.map((r) => [r.org_id, Number(r.fail_n)]));
    const failEventMap = new Map(eventStatsRes.rows.map((r) => [r.org_id, Number(r.fail_n)]));

    const orgs: CrossTenantOrgSnapshot[] = orgsRes.rows.map((o) => ({
      id: o.id,
      name: o.name,
      slug: o.slug,
      active: o.active,
      isSandbox: o.slug.startsWith("sim-sandbox-"),
      createdAt: o.created_at ? new Date(o.created_at).toISOString() : null,
      memberCount: memberCountMap.get(o.id) ?? 0,
      shipmentCount: shipCountMap.get(o.id) ?? 0,
      connectorCount: connCountMap.get(o.id) ?? 0,
      openExceptionCount: excCountMap.get(o.id) ?? 0,
      failedWorkItemCount: deadWorkMap.get(o.id) ?? 0,
      failedAgentRunCount: failRunMap.get(o.id) ?? 0,
      failedIntegrationEventCount: failEventMap.get(o.id) ?? 0,
    }));

    const users: CrossTenantUserSnapshot[] = usersRes.rows.map((u) => ({
      id: u.id,
      orgId: u.org_id,
      orgName: u.org_name,
      orgSlug: u.org_slug,
      isSandbox: u.org_slug.startsWith("sim-sandbox-"),
      email: u.email,
      name: u.name,
      role: u.role,
      active: u.active,
      createdAt: new Date(u.created_at).toISOString(),
      lastLoginAt: u.last_login_at ? new Date(u.last_login_at).toISOString() : null,
    }));

    const failures: CrossTenantFailureSnapshot[] = [];

    for (const ev of authFailRes.rows) {
      failures.push({
        id: `auth-${ev.id}`,
        source: "AUTH",
        orgId: null,
        orgName: null,
        orgSlug: null,
        isSandbox: false,
        title: `Authentication failure (${ev.action})`,
        detail: ev.detail || "Invalid credentials or blocked sign-in attempt.",
        actorOrEntity: ev.actor,
        severity: "HIGH",
        occurredAt: new Date(ev.created_at).toISOString(),
      });
    }

    for (const ev of failedIntRes.rows) {
      const org = orgMeta.get(ev.org_id);
      const slug = org?.slug ?? "";
      failures.push({
        id: `int-${ev.id}`,
        source: "INTEGRATION",
        orgId: ev.org_id,
        orgName: org?.name ?? null,
        orgSlug: slug || null,
        isSandbox: slug.startsWith("sim-sandbox-"),
        title: `${ev.connector_name || "Connector"} ${ev.direction} ${ev.status}`,
        detail: ev.error || ev.summary || "Integration event failed during processing.",
        actorOrEntity: ev.shipment_ref || ev.order_ref || ev.connector_name,
        severity: ev.status === "ERROR" ? "CRITICAL" : "HIGH",
        occurredAt: new Date(ev.created_at).toISOString(),
      });
    }

    for (const wi of deadWorkRes.rows) {
      const org = orgMeta.get(wi.org_id);
      const slug = org?.slug ?? "";
      failures.push({
        id: `work-${wi.id}`,
        source: "QUEUE",
        orgId: wi.org_id,
        orgName: org?.name ?? null,
        orgSlug: slug || null,
        isSandbox: slug.startsWith("sim-sandbox-"),
        title: `Work item ${wi.kind} (${wi.state})`,
        detail: wi.last_error || `Failed after ${wi.attempts} attempt(s).`,
        actorOrEntity: wi.kind,
        severity: wi.state === "DEAD" ? "CRITICAL" : "MEDIUM",
        occurredAt: new Date(wi.updated_at).toISOString(),
      });
    }

    for (const run of failedAgentRes.rows) {
      const org = orgMeta.get(run.org_id);
      const slug = org?.slug ?? "";
      failures.push({
        id: `ai-${run.id}`,
        source: "AI_AGENT",
        orgId: run.org_id,
        orgName: org?.name ?? null,
        orgSlug: slug || null,
        isSandbox: slug.startsWith("sim-sandbox-"),
        title: `Agent ${run.agent} · ${run.job} (${run.status})`,
        detail: run.error || `Model ${run.model} finished with status ${run.status}.`,
        actorOrEntity: run.model || run.agent,
        severity: "HIGH",
        occurredAt: new Date(run.created_at).toISOString(),
      });
    }

    for (const exc of openExcRes.rows) {
      const org = orgMeta.get(exc.org_id);
      const slug = org?.slug ?? "";
      const detailObj = exc.detail ?? {};
      const msg =
        typeof detailObj.message === "string"
          ? detailObj.message
          : typeof detailObj.reason === "string"
            ? detailObj.reason
            : `Detected by ${exc.detected_by}`;
      const sev =
        exc.severity === "CRITICAL" ||
        exc.severity === "HIGH" ||
        exc.severity === "MEDIUM" ||
        exc.severity === "LOW"
          ? exc.severity
          : "MEDIUM";
      failures.push({
        id: `exc-${exc.id}`,
        source: "EXCEPTION",
        orgId: exc.org_id,
        orgName: org?.name ?? null,
        orgSlug: slug || null,
        isSandbox: slug.startsWith("sim-sandbox-"),
        title: `${exc.kind} exception (${exc.state})`,
        detail: msg,
        actorOrEntity: exc.detected_by,
        severity: sev,
        occurredAt: new Date(exc.created_at).toISOString(),
      });
    }

    failures.sort(
      (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
    );

    const totalAgentRuns = agentStatsRes.rows.reduce(
      (s, r) => s + Number(r.total_n),
      0,
    );
    const failedAgentRuns = agentStatsRes.rows.reduce(
      (s, r) => s + Number(r.fail_n),
      0,
    );
    const weightedAgentLatency = agentStatsRes.rows.reduce(
      (s, r) => s + Number(r.avg_ms ?? 0) * Number(r.total_n),
      0,
    );
    const totalIntegrationEvents = eventStatsRes.rows.reduce(
      (s, r) => s + Number(r.total_n),
      0,
    );
    const failedIntegrationEvents = eventStatsRes.rows.reduce(
      (s, r) => s + Number(r.fail_n),
      0,
    );
    const weightedEventLatency = eventStatsRes.rows.reduce(
      (s, r) => s + Number(r.avg_ms ?? 0) * Number(r.total_n),
      0,
    );

    return {
      storageMode: "postgres",
      generatedAt: new Date().toISOString(),
      activeSessionCount: Number(sessionCountRes.rows[0]?.n ?? 0),
      orgs,
      users,
      failures: failures.slice(0, 200),
      health: {
        totalAgentRuns,
        failedAgentRuns,
        avgAgentLatencyMs:
          totalAgentRuns > 0 ? Math.round(weightedAgentLatency / totalAgentRuns) : 0,
        totalIntegrationEvents,
        failedIntegrationEvents,
        avgIntegrationLatencyMs:
          totalIntegrationEvents > 0
            ? Math.round(weightedEventLatency / totalIntegrationEvents)
            : 0,
        activeConnectors: connectorStatsRes.rows.reduce(
          (s, r) => s + Number(r.active_n),
          0,
        ),
        openExceptions: excCountsRes.rows.reduce((s, r) => s + Number(r.n), 0),
        deadWorkItems: workCountsRes.rows.reduce((s, r) => s + Number(r.dead_n), 0),
        pendingOrRunningWorkItems: workCountsRes.rows.reduce(
          (s, r) => s + Number(r.pending_n),
          0,
        ),
        failedLoginCount: authFailRes.rows.filter((a) => a.action === "LOGIN_FAILED").length,
        supportTicketCount: Number(supportCountRes.rows[0]?.n ?? 0),
      },
    };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback errors
    }
    if (isConnectionError(err)) {
      markPgUnavailable();
      return readLocalCrossTenantSnapshot();
    }
    throw err;
  } finally {
    try {
      await client.query("SELECT set_config('app.system', '', false)");
      client.release();
    } catch (err) {
      client.release(err as Error);
    }
  }
}

/** True when Postgres is reachable — lets pages show a real message instead
 *  of a stack trace when the container is not running. */
export async function isReachable(): Promise<boolean> {
  if (!realPool || isPgInCooldown()) return false;
  try {
    await realPool.query("SELECT 1");
    clearPgCooldown();
    return true;
  } catch (err) {
    if (isConnectionError(err)) {
      markPgUnavailable();
    }
    return false;
  }
}
