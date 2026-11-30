"use client";

import { useState } from "react";
import {
  KeyRound,
  RefreshCw,
  Shield,
  Copy,
  Check,
  Webhook,
  Lock,
} from "lucide-react";
import type { WorkspaceSecurityProfile } from "@/lib/workspace-admin";

interface Props {
  initialSecurity: WorkspaceSecurityProfile;
  origin: string;
}

export function WorkspaceSecurityPanel({ initialSecurity, origin }: Props) {
  const [security, setSecurity] =
    useState<WorkspaceSecurityProfile>(initialSecurity);
  const [whatsappPhoneNumberId, setWhatsappPhoneNumberId] = useState(
    initialSecurity.whatsappPhoneNumberId ?? "",
  );
  const [whatsappVerifyToken, setWhatsappVerifyToken] = useState("");
  const [whatsappAppSecret, setWhatsappAppSecret] = useState("");
  const [telegramWebhookSecret, setTelegramWebhookSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealedIntakeKey, setRevealedIntakeKey] = useState<string | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);

  async function runAction(
    payload: Record<string, unknown>,
    successMsg: string,
  ) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/workspace/security", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        security?: WorkspaceSecurityProfile;
        intakeApiKey?: string;
      };
      if (!res.ok || !data.ok) {
        setNotice({
          tone: "err",
          text: data.error ?? "Security update failed.",
        });
        return;
      }
      if (data.security) setSecurity(data.security);
      if (data.intakeApiKey) {
        setRevealedIntakeKey(data.intakeApiKey);
      }
      setWhatsappVerifyToken("");
      setWhatsappAppSecret("");
      setTelegramWebhookSecret("");
      setNotice({ tone: "ok", text: successMsg });
    } catch {
      setNotice({
        tone: "err",
        text: "Network error updating workspace security.",
      });
    } finally {
      setBusy(false);
    }
  }

  function copyValue(key: string, value: string) {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const whatsappWebhookUrl = `${origin}/api/webhooks/whatsapp?workspace=${encodeURIComponent(security.webhookToken)}`;
  const telegramWebhookUrl = `${origin}/api/webhooks/telegram?workspace=${encodeURIComponent(security.webhookToken)}`;
  const externalIntakeUrl = `${origin}/api/intake/external`;

  return (
    <div className="ws-panel-stack">
      {notice ? (
        <div role="status" className="biz-notice" data-tone={notice.tone}>
          {notice.text}
        </div>
      ) : null}

      {/* 1. Dedicated Workspace Webhook URLs */}
      <div className="ws-card">
        <div className="ws-card-head">
          <div className="ws-card-title-group">
            <div className="ws-card-title">
              <Webhook size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>Dedicated Workspace Webhook URLs</span>
            </div>
            <p className="ws-card-sub">
              Each URL embeds your workspace routing token so inbound events
              land strictly inside this tenant boundary.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(
                { action: "rotate_webhook_token" },
                "Workspace webhook routing token rotated.",
              )
            }
            className="ws-btn"
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
            <span>Rotate Routing Token</span>
          </button>
        </div>

        <div className="ws-endpoint-list">
          {[
            {
              id: "wa",
              label: "WhatsApp Webhook URL",
              badge: "Meta Cloud API",
              url: whatsappWebhookUrl,
            },
            {
              id: "tg",
              label: "Telegram Webhook URL",
              badge: "Bot API",
              url: telegramWebhookUrl,
            },
            {
              id: "intake",
              label: "External Order / Shipment Intake Endpoint",
              badge: "Requires Intake Key or Connector Key",
              url: externalIntakeUrl,
            },
          ].map((item) => (
            <div key={item.id} className="ws-endpoint-item">
              <div className="ws-endpoint-meta">
                <span className="ws-endpoint-label">{item.label}</span>
                <span className="ws-endpoint-badge">{item.badge}</span>
              </div>
              <div className="ws-endpoint-box">
                <code className="ws-endpoint-code">{item.url}</code>
                <button
                  type="button"
                  onClick={() => copyValue(item.id, item.url)}
                  className="ws-btn ws-btn-sm"
                >
                  {copiedKey === item.id ? (
                    <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Copy size={13} strokeWidth={2} aria-hidden="true" />
                  )}
                  <span>{copiedKey === item.id ? "Copied" : "Copy"}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Workspace External Intake API Key */}
      <div className="ws-card">
        <div className="ws-card-head">
          <div className="ws-card-title-group">
            <div className="ws-card-title">
              <KeyRound size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>Workspace External Intake API Key</span>
            </div>
            <p className="ws-card-sub">
              {security.hasIntakeApiKey
                ? `Active key prefix: ${security.intakeApiKeyPrefix ?? ""}•••• (pass via Authorization: Bearer <key> or X-Workspace-Intake-Key)`
                : "No intake key configured yet. External API intake rejects unauthenticated requests."}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              runAction(
                { action: "rotate_intake_key" },
                "New workspace intake API key generated. Copy it now — it will not be shown again.",
              )
            }
            className="ws-btn ws-btn-primary"
          >
            <KeyRound size={14} strokeWidth={2} aria-hidden="true" />
            <span>
              {security.hasIntakeApiKey
                ? "Rotate Intake Key"
                : "Generate Intake Key"}
            </span>
          </button>
        </div>

        {revealedIntakeKey ? (
          <div className="ws-key-reveal">
            <div className="ws-key-reveal-head">
              <span className="ws-key-reveal-title">
                New Intake API Key (copy and store securely — shown only once)
              </span>
              <button
                type="button"
                onClick={() => copyValue("intake_key", revealedIntakeKey)}
                className="ws-btn ws-btn-sm"
              >
                {copiedKey === "intake_key" ? (
                  <Check size={13} strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Copy size={13} strokeWidth={2} aria-hidden="true" />
                )}
                <span>
                  {copiedKey === "intake_key" ? "Copied" : "Copy key"}
                </span>
              </button>
            </div>
            <code className="ws-key-reveal-code">{revealedIntakeKey}</code>
          </div>
        ) : null}
      </div>

      {/* 3. Webhook Signature Verification Secrets */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runAction(
            {
              action: "update_channel_secrets",
              whatsappPhoneNumberId,
              whatsappVerifyToken: whatsappVerifyToken || undefined,
              whatsappAppSecret: whatsappAppSecret || undefined,
              telegramWebhookSecret: telegramWebhookSecret || undefined,
            },
            "Channel webhook verification secrets updated.",
          );
        }}
        className="ws-card"
      >
        <div className="ws-card-head">
          <div className="ws-card-title-group">
            <div className="ws-card-title">
              <Shield size={16} strokeWidth={1.85} aria-hidden="true" />
              <span>Webhook Signature Verification Secrets</span>
            </div>
            <p className="ws-card-sub">
              Cryptographic verification tokens used to authenticate inbound
              Meta Cloud API and Telegram webhook payloads.
            </p>
          </div>
        </div>

        <div className="ws-form-grid-2">
          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="ws-wa-phone-id" className="ws-field-label">
                WhatsApp Phone Number ID
              </label>
              <span className="ws-field-hint">Meta Cloud API identifier</span>
            </div>
            <input
              id="ws-wa-phone-id"
              type="text"
              value={whatsappPhoneNumberId}
              onChange={(e) => setWhatsappPhoneNumberId(e.target.value)}
              placeholder="e.g. 104928374650192"
              className="ws-input mono"
            />
          </div>

          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="ws-wa-verify-token" className="ws-field-label">
                WhatsApp Verify Token
              </label>
              <span
                className="ws-field-badge"
                data-configured={security.hasWhatsappVerifyToken}
              >
                {security.hasWhatsappVerifyToken
                  ? "Configured · enter to replace"
                  : "Required for Meta handshake"}
              </span>
            </div>
            <input
              id="ws-wa-verify-token"
              type="password"
              value={whatsappVerifyToken}
              onChange={(e) => setWhatsappVerifyToken(e.target.value)}
              placeholder="Leave blank to keep existing"
              className="ws-input"
            />
          </div>

          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="ws-wa-app-secret" className="ws-field-label">
                WhatsApp App Secret (HMAC-SHA256)
              </label>
              <span
                className="ws-field-badge"
                data-configured={security.hasWhatsappAppSecret}
              >
                {security.hasWhatsappAppSecret
                  ? "Configured · enter to replace"
                  : "Verifies POST signatures"}
              </span>
            </div>
            <input
              id="ws-wa-app-secret"
              type="password"
              value={whatsappAppSecret}
              onChange={(e) => setWhatsappAppSecret(e.target.value)}
              placeholder="Meta App Secret"
              className="ws-input"
            />
          </div>

          <div className="ws-field">
            <div className="ws-field-head">
              <label htmlFor="ws-tg-webhook-secret" className="ws-field-label">
                Telegram Webhook Secret Token
              </label>
              <span
                className="ws-field-badge"
                data-configured={security.hasTelegramWebhookSecret}
              >
                {security.hasTelegramWebhookSecret
                  ? "Configured · enter to replace"
                  : "setWebhook secret_token"}
              </span>
            </div>
            <input
              id="ws-tg-webhook-secret"
              type="password"
              value={telegramWebhookSecret}
              onChange={(e) => setTelegramWebhookSecret(e.target.value)}
              placeholder="X-Telegram-Bot-Api-Secret-Token"
              className="ws-input"
            />
          </div>
        </div>

        <div className="ws-card-foot">
          <span className="ws-foot-note">
            <Lock size={13} strokeWidth={2} aria-hidden="true" />
            <span>
              Secrets are encrypted at rest and never exposed after saving.
            </span>
          </span>
          <button
            type="submit"
            disabled={busy}
            className="ws-btn ws-btn-primary"
          >
            <Shield size={14} strokeWidth={2} aria-hidden="true" />
            <span>Save Verification Secrets</span>
          </button>
        </div>
      </form>
    </div>
  );
}
