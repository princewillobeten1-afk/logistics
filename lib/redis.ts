import Redis from "ioredis";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

const globalForRedis = globalThis as unknown as {
  logisticsRedis?: Redis;
  logisticsRedisUrl?: string;
  redisUnavailableUntil?: number;
};

const REDIS_COOLDOWN_MS = 15_000;

function getConfiguredRedisUrl(): string | null {
  const raw = process.env.REDIS_URL?.trim();
  if (!raw) return null;
  if (!/^rediss?:\/\//i.test(raw)) return null;
  return raw;
}

export function isRedisConfigured(): boolean {
  return Boolean(getConfiguredRedisUrl());
}

export function isRedisInCooldown(): boolean {
  return Boolean(
    globalForRedis.redisUnavailableUntil &&
      Date.now() < globalForRedis.redisUnavailableUntil,
  );
}

export function markRedisUnavailable(): void {
  globalForRedis.redisUnavailableUntil = Date.now() + REDIS_COOLDOWN_MS;
}

export function clearRedisCooldown(): void {
  globalForRedis.redisUnavailableUntil = undefined;
}

/**
 * Returns a shared `ioredis` client when `REDIS_URL` is configured and not in
 * circuit-breaker cooldown. Returns `null` cleanly otherwise so callers fall
 * back to PostgreSQL or process memory without blocking requests.
 */
export function getRedisClient(): Redis | null {
  const url = getConfiguredRedisUrl();
  if (!url || isRedisInCooldown()) return null;

  if (globalForRedis.logisticsRedis && globalForRedis.logisticsRedisUrl === url) {
    return globalForRedis.logisticsRedis;
  }

  try {
    const isTls = url.toLowerCase().startsWith("rediss://");
    const client = new Redis(url, {
      connectTimeout: 5_000,
      commandTimeout: 3_000,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
      lazyConnect: true,
      retryStrategy: (times) => (times > 2 ? null : Math.min(times * 200, 1_000)),
      ...(isTls ? { tls: { rejectUnauthorized: false } } : {}),
    });

    client.on("error", () => {
      markRedisUnavailable();
    });
    client.on("ready", () => {
      clearRedisCooldown();
    });

    globalForRedis.logisticsRedis = client;
    globalForRedis.logisticsRedisUrl = url;
    return client;
  } catch {
    markRedisUnavailable();
    return null;
  }
}

function tenantCacheKey(orgId: string, key: string): string {
  const verifiedOrgId = assertVerifiedOrgId(orgId, "redis.tenantCacheKey");
  const normalized = key.trim().replace(/[^a-zA-Z0-9:._-]/g, "_");
  return `logisops:org:${verifiedOrgId}:cache:${normalized}`;
}

export async function cacheGetJson<T>(orgId: string, key: string): Promise<T | null> {
  const client = getRedisClient();
  if (!client) return null;
  try {
    const raw = await client.get(tenantCacheKey(orgId, key));
    clearRedisCooldown();
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    markRedisUnavailable();
    return null;
  }
}

export async function cacheSetJson(
  orgId: string,
  key: string,
  value: unknown,
  ttlSeconds: number,
): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;
  try {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    await client.set(tenantCacheKey(orgId, key), JSON.stringify(value), "EX", safeTtl);
    clearRedisCooldown();
    return true;
  } catch {
    markRedisUnavailable();
    return false;
  }
}

export async function cacheDel(orgId: string, key: string): Promise<boolean> {
  const client = getRedisClient();
  if (!client) return false;
  try {
    await client.del(tenantCacheKey(orgId, key));
    clearRedisCooldown();
    return true;
  } catch {
    markRedisUnavailable();
    return false;
  }
}

export async function pingRedis(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const client = getRedisClient();
  if (!client) {
    return {
      ok: false,
      error: isRedisConfigured() ? "Redis in cooldown" : "REDIS_URL not configured",
    };
  }
  const started = Date.now();
  try {
    const pong = await client.ping();
    clearRedisCooldown();
    return { ok: pong === "PONG", latencyMs: Date.now() - started };
  } catch (err) {
    markRedisUnavailable();
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
