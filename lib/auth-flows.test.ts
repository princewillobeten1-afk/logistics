import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";

import {
  applyAuthCookiesToResponse,
  isHttpsRequest,
  requestPasswordReset,
  resetPassword,
  resolveCookieCandidates,
  sessionCookieOptions,
  shouldUsePartitionedCookie,
  signIn,
  signInWithGoogle,
  signUp,
  verifyActiveSessionToken,
} from "./auth";
import { identityQuery, resetLocalStoreForTests } from "./db";
import {
  resolvePublicOrigin,
  sanitizeAuthRedirectTarget,
  verifySameOriginMutation,
} from "./request-origin";

const LOCAL_STORE_PATH =
  process.env.LOGISTICS_LOCAL_STORE_PATH?.trim() ||
  "/tmp/logistics-local-store.json";

function withEnv<T>(
  patch: Record<string, string | undefined>,
  fn: () => T,
): T {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const out = fn();
    if (out instanceof Promise) {
      return out.finally(restore) as T;
    }
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

let storeBackup: string | null = null;

test.before(() => {
  storeBackup = existsSync(LOCAL_STORE_PATH)
    ? readFileSync(LOCAL_STORE_PATH, "utf8")
    : null;
  resetLocalStoreForTests();
});

test.after(() => {
  if (storeBackup !== null) {
    writeFileSync(LOCAL_STORE_PATH, storeBackup, "utf8");
  } else if (existsSync(LOCAL_STORE_PATH)) {
    rmSync(LOCAL_STORE_PATH, { force: true });
  }
});

test("isHttpsRequest respects local HTTP/loopback requests even when APP_URL is https", () => {
  withEnv(
    {
      APP_URL: "https://ais-dev-example.europe-west2.run.app",
      NODE_ENV: "development",
    },
    () => {
      assert.equal(
        isHttpsRequest(
          new Headers({
            host: "localhost:3000",
            origin: "http://localhost:3000",
          }),
        ),
        false,
      );
      assert.equal(
        isHttpsRequest(
          new Headers({
            host: "127.0.0.1:3000",
            "x-forwarded-proto": "http",
          }),
        ),
        false,
      );
      assert.equal(
        isHttpsRequest(
          new Headers({
            host: "app.vercel.app",
            "x-forwarded-proto": "https",
          }),
        ),
        true,
      );
      assert.equal(
        isHttpsRequest(
          new Headers({
            host: "control-tower.vercel.app",
          }),
        ),
        true,
      );
    },
  );
});

test("verifySameOriginMutation and resolvePublicOrigin support localhost, Cloud Run, and Vercel default ports", () => {
  const req = new NextRequest("https://app.vercel.app/api/auth/login", {
    method: "POST",
    headers: {
      origin: "https://app.vercel.app",
      "x-forwarded-host": "app.vercel.app:443",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(verifySameOriginMutation(req), true);
  assert.equal(resolvePublicOrigin(req.headers, true), "https://app.vercel.app");

  const localReq = new NextRequest("http://localhost:3000/api/auth/forgot-password", {
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      host: "localhost:3000",
    },
  });
  assert.equal(verifySameOriginMutation(localReq), true);
  assert.equal(
    resolvePublicOrigin(localReq.headers, false),
    "http://localhost:3000",
  );
});

test("sanitizeAuthRedirectTarget blocks open redirects and auth-entry loops", () => {
  assert.equal(sanitizeAuthRedirectTarget(undefined), "/");
  assert.equal(sanitizeAuthRedirectTarget(""), "/");
  assert.equal(sanitizeAuthRedirectTarget("/orders?x=1"), "/orders?x=1");
  assert.equal(sanitizeAuthRedirectTarget("/fleet#active"), "/fleet#active");
  assert.equal(sanitizeAuthRedirectTarget("/login"), "/");
  assert.equal(sanitizeAuthRedirectTarget("/login?next=/orders"), "/");
  assert.equal(sanitizeAuthRedirectTarget("/signup"), "/");
  assert.equal(sanitizeAuthRedirectTarget("/forgot-password"), "/");
  assert.equal(sanitizeAuthRedirectTarget("/reset-password?token=abc"), "/");
  assert.equal(sanitizeAuthRedirectTarget("//evil.com"), "/");
  assert.equal(sanitizeAuthRedirectTarget("/\\evil.com"), "/");
  assert.equal(sanitizeAuthRedirectTarget("https://evil.com"), "/");
});

test("email signup and case-insensitive email sign-in create isolated session and validate passwords", async () => {
  resetLocalStoreForTests();

  const signup = await signUp({
    companyName: "Alpha Freight Ltd",
    name: "Ada Lovelace",
    email: "Ada@AlphaFreight.io",
    password: "StrongPassword!123",
  });
  assert.equal(signup.ok, true);
  if (!signup.ok) return;
  assert.ok(signup.cookie?.token);

  const wrong = await signIn("ada@alphafreight.io", "WrongPassword!123");
  assert.equal(wrong.ok, false);

  const login = await signIn("ADA@ALPHAFREIGHT.IO", "StrongPassword!123");
  assert.equal(login.ok, true);
  if (!login.ok) return;
  assert.equal(login.user.email, "ada@alphafreight.io");
  assert.equal(login.user.orgName, "Alpha Freight Ltd");

  const sessionUser = await verifyActiveSessionToken(login.cookie?.token);
  assert.ok(sessionUser);
  assert.equal(sessionUser.id, login.user.id);
});

test("Google sign-in accepts any arbitrary Google email/domain and provisions isolated workspaces", async () => {
  resetLocalStoreForTests();

  const googleAccounts = [
    { email: "alice.operator@gmail.com", name: "Alice Operator", company: "Alice Logistics" },
    { email: "bob@acmecargo.co.uk", name: "Bob Cargo", company: "Acme Cargo UK" },
    { email: "carol.dispatch@logistics.ng", name: "Carol Dispatch", company: null },
  ];

  const orgIds = new Set<string>();
  for (const acc of googleAccounts) {
    const res = await signInWithGoogle({
      email: acc.email,
      name: acc.name,
      companyName: acc.company,
    });
    assert.equal(res.ok, true, `Expected ${acc.email} to sign in with Google`);
    if (!res.ok) continue;
    assert.equal(res.user.email, acc.email);
    orgIds.add(res.user.orgId);

    // Signing in a second time reuses the same user and workspace
    const again = await signInWithGoogle({
      email: acc.email.toUpperCase(),
      name: acc.name,
    });
    assert.equal(again.ok, true);
    if (again.ok) {
      assert.equal(again.user.id, res.user.id);
      assert.equal(again.user.orgId, res.user.orgId);
    }
  }

  assert.equal(orgIds.size, 3);
});

test("forgot password and reset password flow updates credentials, revokes prior sessions, and respects single-use tokens", async () => {
  resetLocalStoreForTests();

  const created = await signUp({
    companyName: "Recovery Freight Co",
    name: "Grace Hopper",
    email: "grace@recoveryfreight.com",
    password: "OldPassword!123",
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const oldSessionToken = created.cookie?.token;
  assert.ok(oldSessionToken);

  await withEnv(
    {
      NODE_ENV: "development",
      VERCEL_ENV: undefined,
      SMTP_HOST: undefined,
      RESEND_API_KEY: undefined,
    },
    async () => {
      const resetReq = await requestPasswordReset("grace@recoveryfreight.com", {
        origin: "https://preview.example.run.app",
      });
      assert.equal(resetReq.ok, true);
      if (!resetReq.ok) return;
      assert.equal(resetReq.delivery, "preview");
      if (!resetReq.previewResetUrl) {
        assert.fail("Expected previewResetUrl to be returned in development preview mode");
      }
      assert.ok(
        resetReq.previewResetUrl.startsWith(
          "https://preview.example.run.app/reset-password?token=",
        ),
      );

      const url = new URL(resetReq.previewResetUrl);
      const token = url.searchParams.get("token") ?? "";
      assert.ok(token.length > 10);

      const applied = await resetPassword(token, "NewSecurePass!456");
      assert.equal(applied.ok, true);

      // Reusing the same token fails
      const reused = await resetPassword(token, "AnotherPass!789");
      assert.equal(reused.ok, false);

      // Old session was revoked
      const oldSession = await verifyActiveSessionToken(oldSessionToken);
      assert.equal(oldSession, null);

      // Old password fails, new password succeeds
      const oldLogin = await signIn("grace@recoveryfreight.com", "OldPassword!123");
      assert.equal(oldLogin.ok, false);

      const newLogin = await signIn("grace@recoveryfreight.com", "NewSecurePass!456");
      assert.equal(newLogin.ok, true);

      // Unknown email reveals nothing (suppressed, no previewResetUrl)
      const unknownReq = await requestPasswordReset("nobody@example.com", {
        origin: "https://preview.example.run.app",
      });
      assert.equal(unknownReq.ok, true);
      if (unknownReq.ok) {
        assert.equal(unknownReq.previewResetUrl, undefined);
      }
    },
  );

  // Production without mail provider configured fails cleanly without leaking reset links
  await withEnv(
    {
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      SMTP_HOST: undefined,
      RESEND_API_KEY: undefined,
    },
    async () => {
      const prodRes = await requestPasswordReset("grace@recoveryfreight.com", {
        origin: "https://prod.vercel.app",
      });
      assert.equal(prodRes.ok, false);
      if (!prodRes.ok) {
        assert.equal(prodRes.delivery, "unconfigured");
      }
    },
  );
});

test("Vercel cross-container v1 session tokens hydrate across fresh containers and reject tampering or expiry", async () => {
  await withEnv(
    {
      VERCEL: "1",
      SESSION_SECRET: "test-vercel-secret-key-for-hmac-signing",
    },
    async () => {
      resetLocalStoreForTests();

      const signup = await signUp({
        companyName: "Lagos Express Freight",
        name: "Tunde Bakare",
        email: "tunde@lagosexpress.ng",
        password: "StrongPassword!123",
      });
      assert.equal(signup.ok, true);
      if (!signup.ok) return;
      const token = signup.cookie?.token ?? "";
      assert.ok(token.startsWith("v1."), `Expected signed v1 token, got ${token.slice(0, 8)}`);

      // Simulate routing to a completely different cold Vercel Serverless container
      resetLocalStoreForTests();

      const verified = await verifyActiveSessionToken(token);
      assert.ok(verified, "Expected v1 token to verify and hydrate across cold container");
      assert.equal(verified.email, "tunde@lagosexpress.ng");
      assert.equal(verified.orgName, "Lagos Express Freight");

      // Tampering with payload or signature must fail
      const parts = token.split(".");
      const tamperedSig = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
      assert.equal(await verifyActiveSessionToken(tamperedSig), null);

      const payloadJson = JSON.parse(
        Buffer.from(parts[1], "base64url").toString("utf8"),
      ) as Record<string, unknown>;
      payloadJson.rol = "VIEWER";
      const tamperedBody = Buffer.from(JSON.stringify(payloadJson), "utf8").toString("base64url");
      assert.equal(
        await verifyActiveSessionToken(`${parts[0]}.${tamperedBody}.${parts[2]}`),
        null,
      );

      // Expired v1 token signed with the same secret must still be rejected
      const { createHmac, hkdfSync } = await import("node:crypto");
      const derivedKey = Buffer.from(
        hkdfSync(
          "sha256",
          Buffer.from("test-vercel-secret-key-for-hmac-signing", "utf8"),
          Buffer.from("control-tower-fallback-salt-v1", "utf8"),
          Buffer.from("control-tower-session-v1", "utf8"),
          32,
        ),
      );
      const expiredBody = Buffer.from(
        JSON.stringify({
          ...payloadJson,
          exp: Date.now() - 60_000,
        }),
        "utf8",
      ).toString("base64url");
      const expiredSig = createHmac("sha256", derivedKey)
        .update(`v1.${expiredBody}`, "utf8")
        .digest("base64url");
      assert.equal(
        await verifyActiveSessionToken(`v1.${expiredBody}.${expiredSig}`),
        null,
      );
    },
  );
});

test("v1 fallback tokens are revoked on explicit signOut delete and resetPassword", async () => {
  await withEnv(
    {
      VERCEL: "1",
      SESSION_SECRET: "test-vercel-secret-key-for-revocation",
    },
    async () => {
      resetLocalStoreForTests();

      const created = await signUp({
        companyName: "Revoke Freight Ltd",
        name: "Ngozi Okafor",
        email: "ngozi@revokefreight.io",
        password: "StrongPassword!123",
      });
      assert.equal(created.ok, true);
      if (!created.ok) return;
      const firstToken = created.cookie?.token ?? "";
      assert.ok(firstToken.startsWith("v1."));

      // Simulate sign-out session deletion
      await identityQuery("DELETE FROM sessions WHERE token = $1", [firstToken]);
      assert.equal(await verifyActiveSessionToken(firstToken), null);

      // Re-login then reset password -> revokes v1 token as well
      const loggedIn = await signIn("ngozi@revokefreight.io", "StrongPassword!123");
      assert.equal(loggedIn.ok, true);
      if (!loggedIn.ok) return;
      const secondToken = loggedIn.cookie?.token ?? "";
      assert.ok(secondToken.startsWith("v1."));

      await withEnv(
        {
          NODE_ENV: "development",
          VERCEL_ENV: undefined,
          SMTP_HOST: undefined,
          RESEND_API_KEY: undefined,
        },
        async () => {
          const resetReq = await requestPasswordReset("ngozi@revokefreight.io", {
            origin: "https://logimagai.vercel.app",
          });
          assert.equal(resetReq.ok, true);
          if (!resetReq.ok || !resetReq.previewResetUrl) return;
          const resetTok = new URL(resetReq.previewResetUrl).searchParams.get("token") ?? "";
          const resetRes = await resetPassword(resetTok, "BrandNewPass!789");
          assert.equal(resetRes.ok, true);
          assert.equal(await verifyActiveSessionToken(secondToken), null);
        },
      );
    },
  );
});

test("encrypted continuityCookie allows password sign-in across cold Vercel containers while still checking password", async () => {
  await withEnv(
    {
      VERCEL: "1",
      SESSION_SECRET: "test-vercel-continuity-secret",
    },
    async () => {
      resetLocalStoreForTests();

      const signup = await signUp({
        companyName: "Continuity Haulage",
        name: "Chidi Eze",
        email: "chidi@continuity.ng",
        password: "CorrectHorse!123",
      });
      assert.equal(signup.ok, true);
      if (!signup.ok) return;
      const continuityToken = signup.continuityCookie?.value;
      assert.ok(continuityToken?.startsWith("la1."), "Expected sealed la1 continuity cookie");

      // Simulate routing signIn to a fresh cold Vercel container with empty /tmp
      resetLocalStoreForTests();

      const wrongPass = await signIn("chidi@continuity.ng", "WrongHorse!123", {
        continuityToken,
      });
      assert.equal(wrongPass.ok, false);

      const rightPass = await signIn("chidi@continuity.ng", "CorrectHorse!123", {
        continuityToken,
      });
      assert.equal(rightPass.ok, true);
      if (!rightPass.ok) return;
      assert.equal(rightPass.user.email, "chidi@continuity.ng");
      assert.equal(rightPass.user.orgName, "Continuity Haulage");
    },
  );
});

test("shouldUsePartitionedCookie and sessionCookieOptions use Lax on top-level Vercel and None+Partitioned in iframes", () => {
  const expires = new Date(Date.now() + 3600_000);

  const vercelTopLevel = new Headers({
    host: "logimagai.vercel.app",
    "x-forwarded-proto": "https",
    "sec-fetch-dest": "document",
  });
  assert.equal(shouldUsePartitionedCookie(vercelTopLevel, false), false);
  const vercelOpts = sessionCookieOptions(
    isHttpsRequest(vercelTopLevel),
    expires,
    shouldUsePartitionedCookie(vercelTopLevel, false),
  );
  assert.equal(vercelOpts.sameSite, "lax");
  assert.equal(vercelOpts.secure, true);
  assert.equal(vercelOpts.partitioned, false);

  const cloudRunHost = new Headers({
    host: "ais-dev-example.europe-west2.run.app",
    "x-forwarded-proto": "https",
  });
  assert.equal(shouldUsePartitionedCookie(cloudRunHost, false), true);
  const cloudRunOpts = sessionCookieOptions(
    isHttpsRequest(cloudRunHost),
    expires,
    shouldUsePartitionedCookie(cloudRunHost, false),
  );
  assert.equal(cloudRunOpts.sameSite, "none");
  assert.equal(cloudRunOpts.secure, true);
  assert.equal(cloudRunOpts.partitioned, true);

  assert.equal(shouldUsePartitionedCookie(vercelTopLevel, true), true);
  const embeddedIframeHeaders = new Headers({
    host: "logimagai.vercel.app",
    "x-forwarded-proto": "https",
    "sec-fetch-dest": "iframe",
  });
  assert.equal(shouldUsePartitionedCookie(embeddedIframeHeaders, false), true);
});

test("applyAuthCookiesToResponse clears legacy Partitioned cookie before setting live SameSite=Lax cookie", () => {
  const headers = new Headers();
  const expires = new Date(Date.now() + 3600_000);
  applyAuthCookiesToResponse(headers, {
    token: "v1.payload.sig",
    options: sessionCookieOptions(true, expires, false),
  });

  const setCookies = headers.getSetCookie();
  assert.equal(setCookies.length, 2);
  assert.match(setCookies[0], /^logistics_session=;/);
  assert.match(setCookies[0], /Max-Age=0/);
  assert.match(setCookies[0], /Partitioned/);
  assert.match(setCookies[1], /^logistics_session=v1\.payload\.sig;/);
  assert.match(setCookies[1], /SameSite=Lax/);
  assert.doesNotMatch(setCookies[1], /Partitioned/);

  const iframeHeaders = new Headers();
  applyAuthCookiesToResponse(iframeHeaders, {
    token: "v1.iframe.sig",
    options: sessionCookieOptions(true, expires, true),
  });
  const iframeCookies = iframeHeaders.getSetCookie();
  assert.equal(iframeCookies.length, 1);
  assert.match(iframeCookies[0], /SameSite=None/);
  assert.match(iframeCookies[0], /Partitioned/);
});

test("signIn evaluates multiple continuity cookies when a stale duplicate cookie coexists", async () => {
  await withEnv(
    {
      VERCEL: "1",
      SESSION_SECRET: "test-vercel-multi-continuity",
    },
    async () => {
      resetLocalStoreForTests();
      const signup = await signUp({
        companyName: "MultiCookie Freight",
        name: "Bola Ade",
        email: "bola@multicookie.ng",
        password: "StrongPassword!123",
      });
      assert.equal(signup.ok, true);
      if (!signup.ok || !signup.continuityCookie) return;

      resetLocalStoreForTests();

      const res = await signIn("bola@multicookie.ng", "StrongPassword!123", {
        continuityToken: ["stale_invalid_token", signup.continuityCookie.value],
      });
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.user.email, "bola@multicookie.ng");
      }
    },
  );
});

test("resolveCookieCandidates preserves valid v1/la1 tokens even when duplicate stale cookies share the same name", () => {
  const candidates = resolveCookieCandidates(
    "other=1; logistics_session=v1.firstValid; logistics_session=stale_opaque_second",
    [{ name: "logistics_session", value: "stale_opaque_second" }],
    "logistics_session",
  );
  assert.deepEqual(candidates, ["v1.firstValid", "stale_opaque_second"]);
});



