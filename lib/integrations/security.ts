import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const CONNECTOR_KEY_PREFIX = "ct_live_";
export const WEBHOOK_SECRET_PREFIX = "whsec_";

function getSecretEncryptionKey(): Buffer | null {
  const raw = process.env.CREDENTIALS_KEY?.trim();
  if (!raw) return null;
  return createHash("sha256").update(raw, "utf8").digest();
}

function getDerivedFallbackEncryptionKey(): Buffer {
  const seed =
    process.env.SESSION_SECRET?.trim() ||
    process.env.AUTH_SECRET?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.NVIDIA_API_KEY?.trim() ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    process.env.VERCEL_URL?.trim() ||
    "logisops-derived-secret-encryption-key-v1";
  return createHash("sha256")
    .update(`logisops-fallback-seal:${seed}`, "utf8")
    .digest();
}

export function sealWebhookSecret(
  plaintext: string,
  options?: { allowDerivedKey?: boolean },
): string {
  const key = getSecretEncryptionKey();
  if (!key) {
    if (options?.allowDerivedKey) {
      const fallbackKey = getDerivedFallbackEncryptionKey();
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", fallbackKey, iv);
      const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `fbenc:${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
    }
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "CREDENTIALS_KEY must be configured in production before storing integration secrets.",
      );
    }
    return `plain:${plaintext}`;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function unsealWebhookSecret(stored: string): string {
  if (stored.startsWith("plain:")) return stored.slice(6);
  if (stored.startsWith("fbenc:")) {
    const fallbackKey = getDerivedFallbackEncryptionKey();
    const parts = stored.slice(6).split(".");
    if (parts.length !== 3) return stored;
    try {
      const iv = Buffer.from(parts[0], "base64url");
      const tag = Buffer.from(parts[1], "base64url");
      const enc = Buffer.from(parts[2], "base64url");
      const decipher = createDecipheriv("aes-256-gcm", fallbackKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    } catch {
      return stored;
    }
  }
  if (stored.startsWith("enc:")) {
    const key = getSecretEncryptionKey() ?? getDerivedFallbackEncryptionKey();
    const parts = stored.slice(4).split(".");
    if (parts.length !== 3) return stored;
    try {
      const iv = Buffer.from(parts[0], "base64url");
      const tag = Buffer.from(parts[1], "base64url");
      const enc = Buffer.from(parts[2], "base64url");
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    } catch {
      return stored;
    }
  }
  return stored;
}

function stripDefaultPort(host: string): string {
  return host.trim().toLowerCase().replace(/:(80|443)$/, "");
}

export function verifySameOriginRequest(headers: Headers): boolean {
  const origin = headers.get("origin")?.trim();
  const xRequestedWith = headers.get("x-requested-with")?.trim();
  const forwardedHost = headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const host = headers.get("host")?.split(",")[0]?.trim().toLowerCase();

  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return false;
      }
      const originHost = stripDefaultPort(parsed.host);
      if (
        (forwardedHost && originHost === stripDefaultPort(forwardedHost)) ||
        (host && originHost === stripDefaultPort(host))
      ) {
        return true;
      }
      if (xRequestedWith === "XMLHttpRequest") {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  return xRequestedWith === "XMLHttpRequest";
}

export function generateConnectorApiKey(): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const raw = randomBytes(24).toString("base64url");
  const plaintext = `${CONNECTOR_KEY_PREFIX}${raw}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 16),
    hash: hashSecret(plaintext),
  };
}

export function generateWebhookSecret(): {
  plaintext: string;
  sealed: string;
  hash: string;
} {
  const plaintext = `${WEBHOOK_SECRET_PREFIX}${randomBytes(24).toString("base64url")}`;
  return {
    plaintext,
    sealed: sealWebhookSecret(plaintext, { allowDerivedKey: true }),
    hash: hashSecret(plaintext),
  };
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
): boolean {
  if (!signatureHeader || !secret) return false;
  const trimmed = signatureHeader.trim();
  const providedHex = trimmed.startsWith("sha256=") ? trimmed.slice(7) : trimmed;
  if (!/^[a-f0-9]{64}$/i.test(providedHex)) return false;
  const expectedHex = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return timingSafeHexEquals(providedHex.toLowerCase(), expectedHex.toLowerCase());
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata / link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0].toLowerCase();
  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const parseSide = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes(".")) {
        // Dotted-quad IPv4 suffix allowed only as the final token
        if (i !== tokens.length - 1 || isIP(tok) !== 4) return null;
        const octets = tok.split(".").map((n) => Number(n));
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        groups.push(parseInt(tok, 16));
      }
    }
    return groups;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function groupsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  const zeroPrefix5 =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0;

  // ::/96 covers ::/128 (unspecified), ::1/128 (loopback), and deprecated IPv4-compatible addresses (e.g. ::127.0.0.1 / ::7f00:1)
  if (zeroPrefix5 && groups[5] === 0) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (zeroPrefix5 && groups[5] === 0xffff) {
    return isPrivateOrReservedIpv4(groupsToIpv4(groups[6], groups[7]));
  }
  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 embedded IPv4)
  if (groups[0] === 0x0064 && groups[1] === 0xff9b) {
    if (groups[2] === 1) return true;
    if (groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) {
      return isPrivateOrReservedIpv4(groupsToIpv4(groups[6], groups[7]));
    }
  }
  // 100::/64 (discard-only), 2001:db8::/32 (documentation), 2001::/32 (Teredo tunnel)
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) {
    return true;
  }
  if (groups[0] === 0x2001 && (groups[1] === 0x0db8 || groups[1] === 0)) {
    return true;
  }
  // 2002::/16 (6to4 embedded IPv4 in groups[1..2])
  if (groups[0] === 0x2002) {
    return isPrivateOrReservedIpv4(groupsToIpv4(groups[1], groups[2]));
  }
  // fc00::/7 (Unique local), fe80::/10 (Link-local), fec0::/10 (Site-local), ff00::/8 (Multicast)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  if ((groups[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateOrReservedIpv4(ip);
  if (version === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

export function validateOutboundWebhookUrlSyntax(rawUrl: string): {
  ok: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: true, normalizedUrl: undefined };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Outbound webhook URL must be a valid URL." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Outbound webhook URL must use https:// or http://." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "Outbound webhook URL must not embed credentials." };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "Outbound webhook URL is missing a hostname." };
  }

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return {
      ok: false,
      error: "Outbound webhook URL cannot target localhost or internal hostnames.",
    };
  }

  if (isIP(host) !== 0 && isBlockedIpAddress(host)) {
    return {
      ok: false,
      error: "Outbound webhook URL cannot target private, loopback, or metadata IP addresses.",
    };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}

export async function validateOutboundWebhookUrlForDispatch(rawUrl: string): Promise<{
  ok: boolean;
  normalizedUrl?: string;
  error?: string;
}> {
  const syntax = validateOutboundWebhookUrlSyntax(rawUrl);
  if (!syntax.ok || !syntax.normalizedUrl) return syntax;

  const parsed = new URL(syntax.normalizedUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (isIP(host) === 0) {
    try {
      const addresses = await lookup(host, { all: true });
      if (!addresses.length) {
        return { ok: false, error: "Outbound webhook hostname could not be resolved." };
      }
      for (const addr of addresses) {
        if (isBlockedIpAddress(addr.address)) {
          return {
            ok: false,
            error: "Outbound webhook hostname resolves to a restricted network address.",
          };
        }
      }
    } catch {
      return { ok: false, error: "Outbound webhook DNS lookup failed." };
    }
  }

  return syntax;
}

export function validateDatabaseUrlSyntax(rawUrl: string): {
  ok: boolean;
  host?: string;
  port?: number;
  database?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: "PostgreSQL connection URL is required." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Database URL must be a valid postgres:// or postgresql:// URI.",
    };
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return {
      ok: false,
      error: "Only postgres:// and postgresql:// connection URIs are supported for live database sync.",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    return { ok: false, error: "Database URL is missing a hostname." };
  }

  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return {
      ok: false,
      error: "Database URL cannot target localhost or internal network hostnames.",
    };
  }

  if (isIP(host) !== 0 && isBlockedIpAddress(host)) {
    return {
      ok: false,
      error: "Database URL cannot target private, loopback, or metadata IP addresses.",
    };
  }

  const port = parsed.port ? Number(parsed.port) : 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: "Database URL has an invalid port number." };
  }

  const database = parsed.pathname.replace(/^\//, "").trim() || undefined;
  return { ok: true, host, port, database };
}

export async function validateDatabaseUrlForConnect(rawUrl: string): Promise<{
  ok: boolean;
  host?: string;
  port?: number;
  database?: string;
  error?: string;
}> {
  const syntax = validateDatabaseUrlSyntax(rawUrl);
  if (!syntax.ok || !syntax.host) return syntax;

  if (isIP(syntax.host) === 0) {
    try {
      const addresses = await lookup(syntax.host, { all: true });
      if (!addresses.length) {
        return { ok: false, error: "Database hostname could not be resolved." };
      }
      for (const addr of addresses) {
        if (isBlockedIpAddress(addr.address)) {
          return {
            ok: false,
            error: "Database hostname resolves to a restricted network address.",
          };
        }
      }
    } catch {
      return { ok: false, error: "Database hostname DNS lookup failed." };
    }
  }

  return syntax;
}

