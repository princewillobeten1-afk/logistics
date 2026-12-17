"use client";

import { useState } from "react";
import { CheckCircle2, Send, Trash2 } from "lucide-react";
import type { SlackOpsConfigPublic } from "@/lib/dispatch/handover";

export function SlackOpsPanel({
  initialConfig,
  mailConfigured,
}: {
  initialConfig: SlackOpsConfigPublic;
  mailConfigured: boolean;
}) {
  const [config, setConfig] = useState<SlackOpsConfigPublic>(initialConfig);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [channelLabel, setChannelLabel] = useState(initialConfig.channelLabel ?? "#ops-dispatch");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const postAction = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/workspace/slack", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "ControlTowerSettings",
        },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        config?: SlackOpsConfigPublic;
        tested?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setStatusMsg({
          ok: false,
          text: data.error ?? "Slack configuration update failed.",
        });
        return;
      }
      if (data.config) {
        setConfig(data.config);
        setWebhookUrl("");
      }
      setStatusMsg({
        ok: true,
        text: data.tested
          ? "Test alert delivered to Slack!"
          : payload.action === "clear"
            ? "Workspace Slack webhook removed."
            : "Slack Ops Webhook saved securely (AES-256-GCM sealed).",
      });
    } catch {
      setStatusMsg({ ok: false, text: "Network error updating Slack settings." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="slack-status-row">
        <div>
          <strong>In-App Notification Bell</strong>
          <span className="tac-good"> · Active (Live SSE)</span>
        </div>
        <div>
          <strong>Team Email Alerts</strong>
          <span className={mailConfigured ? "tac-good" : "text-muted"}>
            {" "}
            · {mailConfigured ? "Active (SMTP / Resend)" : "Configure SMTP or RESEND_API_KEY in env"}
          </span>
        </div>
        <div>
          <strong>Slack Ops Channel</strong>
          <span className={config.configured ? "tac-good" : "text-muted"}>
            {" "}
            ·{" "}
            {config.configured
              ? `Connected (${config.channelLabel ?? "#ops-dispatch"} · ${config.webhookMasked})`
              : "Not configured"}
          </span>
        </div>
      </div>

      {statusMsg ? (
        <div className={`dw-banner ${statusMsg.ok ? "is-ok" : "is-err"}`}>
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{statusMsg.text}</span>
        </div>
      ) : null}

      <form
        className="dw-form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          void postAction({
            action: "save",
            webhookUrl,
            channelLabel,
          });
        }}
      >
        <label className="tac-field">
          <span>Slack Incoming Webhook URL</span>
          <input
            type="url"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://hooks.slack.com/services/T000/B000/XXXX"
            required
          />
        </label>

        <label className="tac-field">
          <span>Channel Display Label</span>
          <input
            type="text"
            value={channelLabel}
            onChange={(e) => setChannelLabel(e.target.value)}
            placeholder="#ops-dispatch"
          />
        </label>

        <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="submit" className="tac-btn-primary" disabled={busy}>
            <span>{config.configured ? "Update Slack Webhook" : "Connect Slack Ops"}</span>
          </button>

          {config.configured ? (
            <>
              <button
                type="button"
                className="dw-btn-outline"
                disabled={busy}
                onClick={() => void postAction({ action: "test" })}
              >
                <Send size={13} aria-hidden="true" />
                <span>Send Test Slack Alert</span>
              </button>

              {config.source === "workspace" ? (
                <button
                  type="button"
                  className="dw-btn-danger"
                  disabled={busy}
                  onClick={() => void postAction({ action: "clear" })}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Disconnect</span>
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </form>
    </div>
  );
}
