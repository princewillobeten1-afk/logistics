import assert from "node:assert/strict";
import test from "node:test";
import {
  extractBotTokenFromStored,
  sealTelegramCredentials,
  verifyTelegramBotToken,
} from "./telegram";

test("sealTelegramCredentials and extractBotTokenFromStored round-trip bot tokens cleanly", () => {
  const sampleToken = "123456789:AAExampleTelegramBotToken_1234567890";
  const sealed = sealTelegramCredentials(sampleToken);
  assert.notEqual(sealed, sampleToken);

  const extracted = extractBotTokenFromStored(Buffer.from(sealed, "utf8"), {});
  assert.equal(extracted, sampleToken);

  const fromLegacyConfig = extractBotTokenFromStored(null, { bot_token: sampleToken });
  assert.equal(fromLegacyConfig, sampleToken);
});

test("verifyTelegramBotToken rejects malformed tokens locally before making network calls", async () => {
  const bad = await verifyTelegramBotToken("not-a-valid-token");
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.match(bad.error, /Invalid bot token format/i);
  }
});

test("sealTelegramCredentials and configureTelegramChannelInDb succeed in production even when CREDENTIALS_KEY is unset", async () => {
  const { configureTelegramChannelInDb } = await import("./telegram");
  const prevNodeEnv = process.env.NODE_ENV;
  const prevCredKey = process.env.CREDENTIALS_KEY;
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/getMe")) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: 987654321,
            username: "logisops_test_bot",
            first_name: "LogisOps Test Bot",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true, result: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.CREDENTIALS_KEY;

    const sampleToken = "987654321:AAExampleTelegramBotToken_1234567890";
    const sealed = sealTelegramCredentials(sampleToken);
    assert.ok(sealed.startsWith("fbenc:"));
    assert.equal(
      extractBotTokenFromStored(Buffer.from(sealed, "utf8"), {}),
      sampleToken,
    );

    const res = await configureTelegramChannelInDb({
      orgId: "00000000-0000-0000-0000-000000000001",
      fields: { bot_token: sampleToken },
    });
    assert.equal(res.ok, true);
    assert.equal(res.username, "logisops_test_bot");
  } finally {
    globalThis.fetch = origFetch;
    if (prevNodeEnv === undefined) {
      delete (process.env as Record<string, string | undefined>).NODE_ENV;
    } else {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
    if (prevCredKey === undefined) delete process.env.CREDENTIALS_KEY;
    else process.env.CREDENTIALS_KEY = prevCredKey;
  }
});

