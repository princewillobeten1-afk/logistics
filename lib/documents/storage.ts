import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertVerifiedOrgId } from "@/lib/tenant-guard";

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/csv",
  "text/plain",
  "application/json",
]);

function getStorageRoot(): string {
  return path.resolve(
    process.env.DOCUMENT_STORAGE_DIR?.trim() ||
      path.join(os.tmpdir(), "control-tower-documents"),
  );
}

function sanitizeOrgSegment(orgId: string): string {
  const verified = assertVerifiedOrgId(orgId, "documentStorage");
  const clean = verified.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean || clean !== verified) {
    throw new Error("Invalid workspace identifier for document storage.");
  }
  return clean;
}

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || "document.pdf").replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "_").trim();
  const safe = base.replace(/^\.+/, "").slice(0, 140);
  return safe || "document.pdf";
}

/**
 * Resolves a tenant-scoped document path and guarantees the resulting path
 * stays strictly confined within `<STORAGE_ROOT>/<orgId>/`.
 */
export function resolveTenantDocumentPath(
  orgId: string,
  storageKey: string,
): string {
  const safeOrg = sanitizeOrgSegment(orgId);
  if (!storageKey || storageKey.includes("\0") || storageKey.includes("..")) {
    throw new Error("Invalid document storage key.");
  }

  // Storage keys must always be prefixed with `<orgId>/` and contain no traversal
  const normalizedKey = storageKey.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalizedKey.startsWith(`${safeOrg}/`)) {
    throw new Error("Cross-tenant document storage key rejected.");
  }

  const root = getStorageRoot();
  const tenantDir = path.resolve(root, safeOrg);
  const fullPath = path.resolve(root, normalizedKey);

  if (
    fullPath !== tenantDir &&
    !fullPath.startsWith(tenantDir + path.sep)
  ) {
    throw new Error("Path traversal attempt blocked.");
  }
  if (fullPath === tenantDir) {
    throw new Error("Storage key must reference a file inside the tenant directory.");
  }

  return fullPath;
}

export function saveTenantDocumentBlob(input: {
  orgId: string;
  filename: string;
  contentType: string;
  bytes: Buffer;
}): {
  storageKey: string;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
} {
  const safeOrg = sanitizeOrgSegment(input.orgId);
  const cleanType = (input.contentType || "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(cleanType)) {
    throw new Error(
      `Unsupported document type "${cleanType}". Allowed: PDF, PNG, JPEG, CSV, TXT, JSON.`,
    );
  }
  if (!Buffer.isBuffer(input.bytes) || input.bytes.length === 0) {
    throw new Error("Document file cannot be empty.");
  }
  if (input.bytes.length > MAX_DOCUMENT_BYTES) {
    throw new Error("Document exceeds the 10 MB maximum file size.");
  }

  const safeName = sanitizeFilename(input.filename);
  const ext = path.extname(safeName).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 8);
  const objectId = `${randomUUID()}${ext}`;
  const storageKey = `${safeOrg}/${objectId}`;
  const fullPath = resolveTenantDocumentPath(safeOrg, storageKey);

  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, input.bytes);

  const sha256 = createHash("sha256").update(input.bytes).digest("hex");

  return {
    storageKey,
    filename: safeName,
    contentType: cleanType,
    byteSize: input.bytes.length,
    sha256,
  };
}

export function readTenantDocumentBlob(
  orgId: string,
  storageKey: string,
): Buffer | null {
  const fullPath = resolveTenantDocumentPath(orgId, storageKey);
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath);
}

/* -------------------------------------------------------------------------- */
/* S3 / Cloudflare R2 Cloud Object Storage (Zero-Dependency AWS SigV4)        */
/* -------------------------------------------------------------------------- */

export interface S3StorageConfig {
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  prefix: string;
}

export function getS3StorageConfig(): S3StorageConfig | null {
  const bucket = process.env.S3_BUCKET?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !accessKeyId || !secretAccessKey) return null;

  const region = process.env.S3_REGION?.trim() || "auto";
  const customEndpoint = process.env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const endpoint =
    customEndpoint ||
    `https://s3.${encodeURIComponent(region === "auto" ? "us-east-1" : region)}.amazonaws.com`;
  const forcePathStyleEnv = process.env.S3_FORCE_PATH_STYLE?.trim().toLowerCase();
  const forcePathStyle =
    forcePathStyleEnv === "true"
      ? true
      : forcePathStyleEnv === "false"
        ? false
        : Boolean(customEndpoint);
  const prefix = (process.env.S3_KEY_PREFIX?.trim() || "documents").replace(/^\/+|\/+$/g, "");

  return {
    bucket,
    region,
    endpoint,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
    prefix,
  };
}

export interface SupabaseStorageConfig {
  url: string;
  serviceRoleKey: string;
  bucket: string;
}

export function getSupabaseStorageConfig(): SupabaseStorageConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) return null;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || "documents";
  return { url, serviceRoleKey, bucket };
}

export function getStorageBackendStatus(): {
  backend: "s3" | "supabase" | "local";
  persistent: boolean;
  bucket: string | null;
} {
  const s3 = getS3StorageConfig();
  if (s3) return { backend: "s3", persistent: true, bucket: s3.bucket };
  const sb = getSupabaseStorageConfig();
  if (sb) return { backend: "supabase", persistent: true, bucket: sb.bucket };
  return { backend: "local", persistent: false, bucket: null };
}

export function isCloudObjectStorageConfigured(): boolean {
  return getS3StorageConfig() !== null || getSupabaseStorageConfig() !== null;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function encodeS3KeyPath(key: string): string {
  return key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export function buildSignedS3Request(input: {
  config: S3StorageConfig;
  method: "GET" | "PUT" | "DELETE";
  objectKey: string;
  body?: Buffer;
  contentType?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const { config, method, body = Buffer.alloc(0), contentType } = input;
  const normalizedKey = input.objectKey.replace(/^\/+/, "");
  const baseUrl = new URL(config.endpoint);

  let host: string;
  let canonicalUri: string;
  let url: string;
  if (config.forcePathStyle) {
    host = baseUrl.host;
    canonicalUri = `/${encodeURIComponent(config.bucket)}/${encodeS3KeyPath(normalizedKey)}`;
    url = `${baseUrl.protocol}//${host}${canonicalUri}`;
  } else {
    host = `${config.bucket}.${baseUrl.host}`;
    canonicalUri = `/${encodeS3KeyPath(normalizedKey)}`;
    url = `${baseUrl.protocol}//${host}${canonicalUri}`;
  }

  const now = input.now ?? new Date();
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const amzDate = iso.slice(0, 15) + "Z";
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);

  const canonicalHeadersList: Array<[string, string]> = [
    ["host", host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (contentType) {
    canonicalHeadersList.push(["content-type", contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders =
    canonicalHeadersList.map(([k, v]) => `${k}:${v}`).join("\n") + "\n";
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(";");

  const canonicalRequest = [
    method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const headers: Record<string, string> = {
    "x-amz-date": amzDate,
    "x-amz-content-sha256": payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) {
    headers["Content-Type"] = contentType;
  }

  return { url, headers };
}

function assertTenantScopedStorageKey(orgId: string, storageKey: string): string {
  const safeOrg = sanitizeOrgSegment(orgId);
  if (!storageKey || storageKey.includes("\0") || storageKey.includes("..")) {
    throw new Error("Invalid document storage key.");
  }
  const normalized = storageKey.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized.startsWith(`${safeOrg}/`)) {
    throw new Error("Cross-tenant document storage key rejected.");
  }
  return normalized;
}

/**
 * Cloud-first document writer: persists to S3 / Cloudflare R2 when configured
 * (S3_BUCKET + S3_ACCESS_KEY_ID + S3_SECRET_ACCESS_KEY), otherwise falls back
 * transparently to the tenant-isolated local filesystem.
 */
export async function saveTenantDocumentBlobAsync(input: {
  orgId: string;
  filename: string;
  contentType: string;
  bytes: Buffer;
}): Promise<{
  storageKey: string;
  filename: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  backend: "s3" | "supabase" | "local";
}> {
  const s3 = getS3StorageConfig();
  const sb = !s3 ? getSupabaseStorageConfig() : null;
  if (!s3 && !sb) {
    return { ...saveTenantDocumentBlob(input), backend: "local" };
  }

  const safeOrg = sanitizeOrgSegment(input.orgId);
  const cleanType = (input.contentType || "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(cleanType)) {
    throw new Error(
      `Unsupported document type "${cleanType}". Allowed: PDF, PNG, JPEG, CSV, TXT, JSON.`,
    );
  }
  if (!Buffer.isBuffer(input.bytes) || input.bytes.length === 0) {
    throw new Error("Document file cannot be empty.");
  }
  if (input.bytes.length > MAX_DOCUMENT_BYTES) {
    throw new Error("Document exceeds the 10 MB maximum file size.");
  }

  const safeName = sanitizeFilename(input.filename);
  const ext = path
    .extname(safeName)
    .toLowerCase()
    .replace(/[^.a-z0-9]/g, "")
    .slice(0, 8);
  const storageKey = `${safeOrg}/${randomUUID()}${ext}`;

  if (s3) {
    const fullObjectKey = s3.prefix ? `${s3.prefix}/${storageKey}` : storageKey;
    const signed = buildSignedS3Request({
      config: s3,
      method: "PUT",
      objectKey: fullObjectKey,
      body: input.bytes,
      contentType: cleanType,
    });
    const res = await fetch(signed.url, {
      method: "PUT",
      headers: signed.headers,
      body: new Uint8Array(input.bytes),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Cloud object storage upload failed (${res.status}): ${errText.slice(0, 200)}`,
      );
    }
    return {
      storageKey,
      filename: safeName,
      contentType: cleanType,
      byteSize: input.bytes.length,
      sha256: sha256Hex(input.bytes),
      backend: "s3",
    };
  }

  // Supabase Storage fallback (private bucket, auto-created on first 404)
  const sbCfg = sb!;
  const uploadUrl = `${sbCfg.url}/storage/v1/object/${encodeURIComponent(sbCfg.bucket)}/${encodeS3KeyPath(storageKey)}`;
  const doUpload = () =>
    fetch(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sbCfg.serviceRoleKey}`,
        apikey: sbCfg.serviceRoleKey,
        "Content-Type": cleanType,
        "x-upsert": "true",
      },
      body: new Uint8Array(input.bytes),
      signal: AbortSignal.timeout(20_000),
    });

  let res = await doUpload();
  if (res.status === 404 || res.status === 400) {
    // Attempt to create the private bucket once if missing
    await fetch(`${sbCfg.url}/storage/v1/bucket`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sbCfg.serviceRoleKey}`,
        apikey: sbCfg.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: sbCfg.bucket, name: sbCfg.bucket, public: false }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
    res = await doUpload();
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Supabase Storage upload failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  return {
    storageKey,
    filename: safeName,
    contentType: cleanType,
    byteSize: input.bytes.length,
    sha256: sha256Hex(input.bytes),
    backend: "supabase",
  };
}

/**
 * Cloud-first document reader: fetches from S3 / Cloudflare R2 when configured
 * (with strict tenant-prefix validation), falling back to local disk for any
 * pre-migration local blobs.
 */
export async function readTenantDocumentBlobAsync(
  orgId: string,
  storageKey: string,
): Promise<Buffer | null> {
  const normalizedKey = assertTenantScopedStorageKey(orgId, storageKey);
  const s3 = getS3StorageConfig();
  if (s3) {
    const fullObjectKey = s3.prefix
      ? `${s3.prefix}/${normalizedKey}`
      : normalizedKey;
    const signed = buildSignedS3Request({
      config: s3,
      method: "GET",
      objectKey: fullObjectKey,
    });
    const res = await fetch(signed.url, {
      method: "GET",
      headers: signed.headers,
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      return Buffer.from(await res.arrayBuffer());
    }
    if (res.status !== 404) {
      const errText = await res.text().catch(() => "");
      throw new Error(
        `Cloud object storage read failed (${res.status}): ${errText.slice(0, 200)}`,
      );
    }
  }

  const sb = getSupabaseStorageConfig();
  if (sb) {
    const url = `${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}/${encodeS3KeyPath(normalizedKey)}`;
    const res = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${sb.serviceRoleKey}`,
        apikey: sb.serviceRoleKey,
      },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      return Buffer.from(await res.arrayBuffer());
    }
  }

  return readTenantDocumentBlob(orgId, normalizedKey);
}
