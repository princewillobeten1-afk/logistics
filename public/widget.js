(function () {
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (window.__LOGISOPS_WIDGET_LOADED__) return;
  window.__LOGISOPS_WIDGET_LOADED__ = true;

  var scriptEl =
    document.currentScript ||
    document.querySelector('script[data-site-key][src*="widget.js"]');
  var siteKey = scriptEl ? (scriptEl.getAttribute("data-site-key") || "").trim() : "";
  if (!siteKey) return;

  var originAttr = scriptEl ? (scriptEl.getAttribute("data-origin") || "").trim() : "";
  var apiOrigin = originAttr;
  if (!apiOrigin && scriptEl && scriptEl.src) {
    try {
      apiOrigin = new URL(scriptEl.src, window.location.href).origin;
    } catch (_err) {
      apiOrigin = window.location.origin;
    }
  }
  if (!apiOrigin) apiOrigin = window.location.origin;

  var storageKey = "logisops_widget_session_" + siteKey.slice(0, 16);
  var sessionKey = "";
  try {
    sessionKey = window.localStorage.getItem(storageKey) || "";
    if (!sessionKey) {
      sessionKey =
        "web_" +
        Math.random().toString(36).slice(2, 10) +
        "_" +
        Date.now().toString(36);
      window.localStorage.setItem(storageKey, sessionKey);
    }
  } catch (_err) {
    sessionKey = "web_" + Math.random().toString(36).slice(2, 12);
  }

  var state = {
    open: false,
    busy: false,
    botName: "Logistics Support",
    welcomeMessage:
      "Ask about your shipment status, request a delivery update, or place a new order.",
    messages: [],
  };

  var host = document.createElement("div");
  host.id = "logisops-support-widget-root";
  host.style.position = "fixed";
  host.style.right = "20px";
  host.style.bottom = "20px";
  host.style.zIndex = "2147483000";
  document.body.appendChild(host);

  var shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;

  var style = document.createElement("style");
  style.textContent = [
    ":host, * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }",
    ".lops-btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 18px; border-radius: 999px; border: 0; background: #0b665e; color: #ffffff; font-size: 14px; font-weight: 600; cursor: pointer; box-shadow: 0 10px 26px rgba(15, 23, 42, 0.22); }",
    ".lops-btn:hover { background: #084f49; }",
    ".lops-btn:focus-visible { outline: 2px solid #0b665e; outline-offset: 3px; }",
    ".lops-panel { width: min(360px, calc(100vw - 32px)); height: min(500px, calc(100vh - 100px)); background: #ffffff; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 14px; box-shadow: 0 18px 42px rgba(15, 23, 42, 0.24); display: flex; flex-direction: column; overflow: hidden; margin-bottom: 12px; }",
    ".lops-panel[hidden] { display: none; }",
    ".lops-head { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; background: #0b665e; color: #ffffff; }",
    ".lops-title { font-size: 14px; font-weight: 600; margin: 0; }",
    ".lops-close { background: transparent; border: 0; color: #ffffff; font-size: 18px; line-height: 1; cursor: pointer; padding: 4px 6px; border-radius: 6px; }",
    ".lops-close:hover { background: rgba(255,255,255,0.16); }",
    ".lops-log { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: #f8fafc; }",
    ".lops-msg { max-width: 86%; padding: 9px 12px; border-radius: 12px; font-size: 13px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }",
    ".lops-msg.agent { align-self: flex-start; background: #ffffff; border: 1px solid #e2e8f0; color: #0f172a; }",
    ".lops-msg.customer { align-self: flex-end; background: #0b665e; color: #ffffff; }",
    ".lops-form { display: flex; gap: 8px; padding: 10px; border-top: 1px solid #e2e8f0; background: #ffffff; }",
    ".lops-input { flex: 1; min-width: 0; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13px; color: #0f172a; }",
    ".lops-input:focus { outline: 2px solid #0b665e; border-color: #0b665e; }",
    ".lops-send { padding: 9px 14px; border-radius: 8px; border: 0; background: #0b665e; color: #ffffff; font-size: 13px; font-weight: 600; cursor: pointer; }",
    ".lops-send:disabled { opacity: 0.6; cursor: not-allowed; }",
  ].join("\n");
  shadow.appendChild(style);

  var panel = document.createElement("section");
  panel.className = "lops-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Customer Support Chat");
  panel.hidden = true;

  var head = document.createElement("div");
  head.className = "lops-head";

  var titleEl = document.createElement("h2");
  titleEl.className = "lops-title";
  titleEl.textContent = state.botName;

  var closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "lops-close";
  closeBtn.setAttribute("aria-label", "Close support chat");
  closeBtn.textContent = "×";

  head.appendChild(titleEl);
  head.appendChild(closeBtn);

  var logEl = document.createElement("div");
  logEl.className = "lops-log";
  logEl.setAttribute("aria-live", "polite");

  var form = document.createElement("form");
  form.className = "lops-form";

  var input = document.createElement("input");
  input.type = "text";
  input.className = "lops-input";
  input.placeholder = "Track a shipment or ask a question...";
  input.setAttribute("aria-label", "Support message");
  input.maxLength = 2000;

  var sendBtn = document.createElement("button");
  sendBtn.type = "submit";
  sendBtn.className = "lops-send";
  sendBtn.textContent = "Send";

  form.appendChild(input);
  form.appendChild(sendBtn);

  panel.appendChild(head);
  panel.appendChild(logEl);
  panel.appendChild(form);

  var launcher = document.createElement("button");
  launcher.type = "button";
  launcher.className = "lops-btn";
  launcher.setAttribute("aria-label", "Open customer support chat");
  launcher.textContent = "Track & Support";

  shadow.appendChild(panel);
  shadow.appendChild(launcher);

  function renderMessages() {
    logEl.textContent = "";
    for (var i = 0; i < state.messages.length; i += 1) {
      var item = state.messages[i];
      var bubble = document.createElement("div");
      bubble.className = "lops-msg " + (item.role === "customer" ? "customer" : "agent");
      bubble.textContent = item.text;
      logEl.appendChild(bubble);
    }
    logEl.scrollTop = logEl.scrollHeight;
  }

  function setOpen(nextOpen) {
    state.open = Boolean(nextOpen);
    panel.hidden = !state.open;
    if (state.open && state.messages.length === 0) {
      state.messages.push({ role: "agent", text: state.welcomeMessage });
      renderMessages();
    }
    if (state.open) {
      try {
        input.focus();
      } catch (_err) {}
    }
  }

  launcher.addEventListener("click", function () {
    setOpen(!state.open);
  });
  closeBtn.addEventListener("click", function () {
    setOpen(false);
  });

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var text = (input.value || "").trim();
    if (!text || state.busy) return;

    state.messages.push({ role: "customer", text: text });
    input.value = "";
    state.busy = true;
    sendBtn.disabled = true;
    renderMessages();

    fetch(apiOrigin + "/api/widget/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        siteKey: siteKey,
        sessionKey: sessionKey,
        message: text,
      }),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (out) {
        var reply =
          (out.data && (out.data.reply || out.data.error)) ||
          "Sorry, we could not process your request right now.";
        state.messages.push({ role: "agent", text: String(reply) });
      })
      .catch(function () {
        state.messages.push({
          role: "agent",
          text: "Connection error. Please try again in a moment.",
        });
      })
      .finally(function () {
        state.busy = false;
        sendBtn.disabled = false;
        renderMessages();
      });
  });

  fetch(apiOrigin + "/api/widget/chat?siteKey=" + encodeURIComponent(siteKey))
    .then(function (res) {
      return res.ok ? res.json() : null;
    })
    .then(function (cfg) {
      if (!cfg) return;
      if (cfg.enabled === false) {
        host.style.display = "none";
        return;
      }
      if (cfg.botName) {
        state.botName = String(cfg.botName);
        titleEl.textContent = state.botName;
      }
      if (cfg.welcomeMessage) {
        state.welcomeMessage = String(cfg.welcomeMessage);
      }
    })
    .catch(function () {});
})();
