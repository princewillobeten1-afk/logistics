import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSignedS3Request,
  isCloudObjectStorageConfigured,
  readTenantDocumentBlobAsync,
  saveTenantDocumentBlobAsync,
} from "./storage";

const S3_ENV_KEYS = [
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
  "S3_ENDPOINT",
  "S3_REGION",
  "S3_FORCE_PATH_STYLE",
  "S3_KEY_PREFIX",
] as const;

function snapshotEnv(): Record<string, string | undefined> {
  const snap: Record<string, string | undefined> = {};
  for (const k of S3_ENV_KEYS) snap[k] = process.env[k];
  return snap;
}

function restoreEnv(snap: Record<string, string | undefined>): void {
  for (const k of S3_ENV_KEYS) {
    if (snap[k] === undefined) delete process.env[k];
    else process.env[k] = snap[k];
  }
}

test("buildSignedS3Request generates valid AWS4-HMAC-SHA256 SigV4 headers for R2 and S3", () => {
  const r2 = buildSignedS3Request({
    config: {
      bucket: "logisops-docs",
      region: "auto",
      endpoint: "https://acct123.r2.cloudflarestorage.com",
      accessKeyId: "AKIA_TEST_KEY",
      secretAccessKey: "SECRET_TEST_KEY",
      forcePathStyle: true,
      prefix: "documents",
    },
    method: "PUT",
    objectKey: "documents/org_a/pod.pdf",
    body: Buffer.from("PDF-DATA"),
    contentType: "application/pdf",
    now: new Date("2026-12-15T12:00:00.000Z"),
  });

  assert.equal(
    r2.url,
    "https://acct123.r2.cloudflarestorage.com/logisops-docs/documents/org_a/pod.pdf",
  );
  assert.equal(r2.headers["x-amz-date"], "20261215T120000Z");
  assert.match(
    r2.headers.Authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY\/20261215\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  );
});

test("saveTenantDocumentBlobAsync and readTenantDocumentBlobAsync roundtrip S3/R2 and block cross-tenant reads", async () => {
  const envSnap = snapshotEnv();
  const origFetch = globalThis.fetch;
  const mockStore = new Map<string, Uint8Array>();

  process.env.S3_BUCKET = "logisops-prod";
  process.env.S3_ACCESS_KEY_ID = "test-access-key";
  process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.S3_ENDPOINT = "https://mock-r2.example.com";
  process.env.S3_REGION = "auto";

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const key = String(url);
    const method = (init?.method || "GET").toUpperCase();
    if (method === "PUT") {
      const buf =
        init?.body instanceof Uint8Array
          ? init.body
          : Buffer.from(String(init?.body ?? ""));
      mockStore.set(key, buf);
      return new Response(null, { status: 200 });
    }
    if (method === "GET") {
      const hit = mockStore.get(key);
      if (!hit) return new Response("Not found", { status: 404 });
      return new Response(new Uint8Array(hit), { status: 200 });
    }
    return new Response("Unsupported", { status: 405 });
  }) as typeof fetch;

  try {
    assert.equal(isCloudObjectStorageConfigured(), true);
    const payload = Buffer.from("Commercial Invoice #INV-9981");
    const saved = await saveTenantDocumentBlobAsync({
      orgId: "org_alpha_1",
      filename: "invoice.pdf",
      contentType: "application/pdf",
      bytes: payload,
    });

    assert.equal(saved.backend, "s3");
    assert.ok(saved.storageKey.startsWith("org_alpha_1/"));

    const loaded = await readTenantDocumentBlobAsync("org_alpha_1", saved.storageKey);
    assert.ok(loaded);
    assert.equal(loaded.toString("utf8"), "Commercial Invoice #INV-9981");

    await assert.rejects(
      () => readTenantDocumentBlobAsync("org_beta_2", saved.storageKey),
      /Cross-tenant document storage key rejected/i,
    );
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(envSnap);
  }
});
