(() => {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__logisopsWidgetLoaded) return;
  window.__logisopsWidgetLoaded = true;

  const currentScript =
    document.currentScript ||
    document.querySelector('script[data-site-key][src*="widget.js"]');
  const siteKey = currentScript
    ? (currentScript.getAttribute("data-site-key") || "").trim()
    : "";
  if (!siteKey) return;

  let origin = "";
  try {
    const src = currentScript.getAttribute("src") || "";
    origin = src ? new URL(src, window.location.href).origin : window.location.origin;
  } catch {
    origin = window.location.origin;
  }

  const storageKey = `logisops_widget_session_${siteKey.slice(0, 12)}`;
  let sessionKey = "";
  try {
    sessionKey = window.localStorage.getItem(storageKey) || "";
    if (!sessionKey) {
      sessionKey = `widget_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
      window.localStorage.setItem(storageKey, sessionKey);
    }
  } catch {
    sessionKey = `widget_${Date.now().toString(36)}`;
  }

  const host = document.createElement("div");
  host.id = "logisops-support-widget-host";
  const shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;

  const style = document.createElement("style");
  style.textContent = `
    .lw-launcher {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
      display: inline-flex; align-items: center; gap: 8px;
      padding: 10px 16px; border-radius: 9999px; border: 0; cursor: pointer;
      background: #0b665e; color: #ffffff;
      font: 600 13px/1.2 system-ui, -apple-system, Segoe UI, sans-serif;
      box-shadow: 0 8px 24px rgba(15, 23, 42, 0.22);
    }
    .lw-launcher:hover { background: #084f49; }
    .lw-panel {
      position: fixed; right: 20px; bottom: 72px; z-index: 2147483001;
      width: min(360px, calc(100vw - 24px)); height: min(480px, calc(100vh - 104px));
      display: none; flex-direction: column; overflow: hidden;
      background: #ffffff; color: #0f172a; border: 1px solid #cbd5e1;
      border-radius: 12px; box-shadow: 0 18px 40px rgba(15, 23, 42, 0.22);
      font: 13px/1.45 system-ui, -apple-system, Segoe UI, sans-serif;
    }
    .lw-panel[data-open="true"] { display: flex; }
    .lw-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 14px; background: #0b665e; color: #ffffff; font-weight: 600;
    }
    .lw-close {
      background: transparent; border: 0; color: #ffffff; cursor: pointer;
      font-size: 16px; line-height: 1; padding: 2px 6px;
    }
    .lw-messages {
      flex: 1; overflow-y: auto; padding: 12px; display: flex;
      flex-direction: column; gap: 8px; background: #f8fafc;
    }
    .lw-msg {
      max-width: 85%; padding: 8px 11px; border-radius: 10px;
      white-space: pre-wrap; word-break: break-word;
    }
    .lw-msg.agent { align-self: flex-start; background: #ffffff; border: 1px solid #e2e8f0; color: #0f172a; }
    .lw-msg.user { align-self: flex-end; background: #0b665e; color: #ffffff; }
    .lw-form {
      display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e2e8f0; background: #ffffff;
    }
    .lw-input {
      flex: 1; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 10px;
      font: inherit; color: #0f172a; background: #ffffff;
    }
    .lw-send {
      border: 0; border-radius: 8px; padding: 8px 12px; cursor: pointer;
      background: #0b665e; color: #ffffff; font: 600 13px/1 system-ui, sans-serif;
    }
    .lw-send:disabled { opacity: 0.6; cursor: wait; }
  `;

  const wrapper = document.createElement("div");
  wrapper.innerHTML = `
    <div class="lw-panel" role="dialog" aria-label="Customer support chat" data-open="false">
      <div class="lw-header">
        <span class="lw-title">LogisOps Support</span>
        <button type="button" class="lw-close" aria-label="Close support chat">&times;</button>
      </div>
      <div class="lw-messages" aria-live="polite"></div>
      <form class="lw-form">
        <input class="lw-input" type="text" placeholder="Track shipment or place order..." autocomplete="off" required />
        <button class="lw-send" type="submit">Send</button>
      </form>
    </div>
    <button type="button" class="lw-launcher" aria-label="Open customer support chat">
      <span>Support</span>
    </button>
  `;

  shadow.appendChild(style);
  shadow.appendChild(wrapper);

  const panel = wrapper.querySelector(".lw-panel");
  const titleEl = wrapper.querySelector(".lw-title");
  const messagesEl = wrapper.querySelector(".lw-messages");
  const launcher = wrapper.querySelector(".lw-launcher");
  const closeBtn = wrapper.querySelector(".lw-close");
  const form = wrapper.querySelector(".lw-form");
  const input = wrapper.querySelector(".lw-input");
  const sendBtn = wrapper.querySelector(".lw-send");

  function appendMsg(role, text) {
    const div = document.createElement("div");
    div.className = `lw-msg ${role === "user" ? "user" : "agent"}`;
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  let initialized = false;
  async function initWidget() {
    if (initialized) return;
    initialized = true;
    try {
      const res = await fetch(
        `${origin}/api/widget/chat?siteKey=${encodeURIComponent(siteKey)}&sessionKey=${encodeURIComponent(sessionKey)}`,
      );
      const data = await res.json();
      if (res.ok) {
        if (data.botName) titleEl.textContent = String(data.botName);
        if (Array.isArray(data.turns) && data.turns.length > 0) {
          for (const t of data.turns) {
            if (t && t.text) appendMsg(t.role === "customer" ? "user" : "agent", String(t.text));
          }
        } else if (data.welcomeMessage) {
          appendMsg("agent", String(data.welcomeMessage));
        }
      } else {
        appendMsg("agent", (data && data.error) || "Support chat is currently unavailable.");
      }
    } catch {
      appendMsg("agent", "Unable to reach support service right now.");
    }
  }

  launcher.addEventListener("click", () => {
    const open = panel.getAttribute("data-open") === "true";
    panel.setAttribute("data-open", open ? "false" : "true");
    if (!open) {
      initWidget();
      input.focus();
    }
  });

  closeBtn.addEventListener("click", () => {
    panel.setAttribute("data-open", "false");
  });

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const text = (input.value || "").trim();
    if (!text) return;
    input.value = "";
    appendMsg("user", text);
    sendBtn.disabled = true;
    try {
      const res = await fetch(`${origin}/api/widget/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ siteKey, sessionKey, message: text }),
      });
      const data = await res.json();
      if (res.ok && data.reply) {
        appendMsg("agent", String(data.reply));
      } else {
        appendMsg("agent", (data && data.error) || "Could not process your request.");
      }
    } catch {
      appendMsg("agent", "Network error communicating with support.");
    } finally {
      sendBtn.disabled = false;
      input.focus();
    }
  });

  const mount = () => {
    if (document.body && !document.getElementById(host.id)) {
      document.body.appendChild(host);
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }
})();
