import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const DIR = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const CONFIG_PATH = path.join(DIR, "runtime-config.json");

function loadConfig() {
  let fileCfg = {};
  if (fs.existsSync(CONFIG_PATH)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    } catch {
      fileCfg = {};
    }
  }
  const logisopsUrl = (process.env.LOGISOPS_URL || fileCfg.logisopsUrl || "http://127.0.0.1:3100").replace(/\/+$/, "");
  return {
    logisopsUrl,
    meridian: {
      port: Number(process.env.MERIDIAN_PORT || fileCfg.meridian?.port || 4101),
      name: "Meridian Global MedTech & Pharma",
      tagline: "Enterprise Cold-Chain & Pharmaceutical Distribution Portal",
      brandColor: "#0f4c5c",
      accentColor: "#0b665e",
      apiKey: process.env.MERIDIAN_API_KEY || fileCfg.meridian?.apiKey || "",
      siteKey: process.env.MERIDIAN_SITE_KEY || fileCfg.meridian?.siteKey || "",
      orgSlug: fileCfg.meridian?.orgSlug || "meridian-medtech",
    },
    atlas: {
      port: Number(process.env.ATLAS_PORT || fileCfg.atlas?.port || 4102),
      name: "Atlas Continental 3PL & International Freight",
      tagline: "Enterprise Multi-Client 3PL, Customs & Multimodal Freight Portal",
      brandColor: "#1e293b",
      accentColor: "#0284c7",
      apiKey: process.env.ATLAS_API_KEY || fileCfg.atlas?.apiKey || "",
      siteKey: process.env.ATLAS_SITE_KEY || fileCfg.atlas?.siteKey || "",
      orgSlug: fileCfg.atlas?.orgSlug || "atlas-3pl",
    },
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) reject(new Error("Body too large"));
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data, null, 2));
}

async function forwardToLogisOps(url, { method = "POST", headers = {}, body } = {}) {
  const started = Date.now();
  const resp = await fetch(url, {
    method,
    headers,
    body,
  });
  const elapsedMs = Date.now() - started;
  const text = await resp.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text.slice(0, 600) };
  }
  return { status: resp.status, elapsedMs, data: parsed };
}

function renderMeridianHtml(cfg, logisopsUrl) {
  const widgetTag = cfg.siteKey
    ? `<script src="${logisopsUrl}/widget.js" data-site-key="${cfg.siteKey}" defer></script>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${cfg.name}</title>
  <style>
    :root { --bg: #f4f7f9; --card: #ffffff; --ink: #0f172a; --muted: #475569; --brand: ${cfg.brandColor}; --accent: ${cfg.accentColor}; --border: #cbd5e1; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--ink); }
    header { background: var(--brand); color: #fff; padding: 20px 32px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    header h1 { margin: 0; font-size: 20px; }
    header p { margin: 4px 0 0; font-size: 13px; opacity: 0.88; }
    .badge { background: rgba(255,255,255,0.16); padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    main { max-width: 1120px; margin: 24px auto; padding: 0 20px 60px; display: grid; gap: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
    .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
    .kpi span { display: block; font-size: 12px; color: var(--muted); }
    .kpi strong { font-size: 22px; color: var(--brand); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
    .card h2 { margin: 0 0 10px; font-size: 16px; }
    label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin: 8px 0 4px; }
    input, select { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 7px; font-size: 13px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #334155; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 10px; overflow: auto; max-height: 320px; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${cfg.name}</h1>
      <p>${cfg.tagline} · Connected to LogisOps (${logisopsUrl})</p>
    </div>
    <span class="badge">ENTERPRISE · SAP S/4HANA + COLD-CHAIN</span>
  </header>
  <main>
    <section class="kpis">
      <div class="kpi"><span>Enterprise Scale</span><strong>350+ Staff</strong></div>
      <div class="kpi"><span>Cold-Chain Hubs</span><strong>6 Warehouses</strong></div>
      <div class="kpi"><span>Dedicated Fleet</span><strong>85 Reefer Units</strong></div>
      <div class="kpi"><span>Monthly Volume</span><strong>9,500 Shipments</strong></div>
    </section>
    <section class="grid">
      <div class="card">
        <h2>Place Cold-Chain B2B Order</h2>
        <form id="orderForm">
          <div class="row">
            <div><label>Origin Hub</label><input name="originCity" value="Lagos" required /></div>
            <div><label>Destination</label><input name="destinationCity" value="Abuja" required /></div>
          </div>
          <label>Cargo Description</label>
          <input name="cargoDescription" value="mRNA Vaccine Thermal Pallets (2-8C)" required />
          <div class="row">
            <div><label>Weight (kg)</label><input name="weightKg" type="number" value="480" required /></div>
            <div><label>Units</label><input name="quantity" type="number" value="12" required /></div>
          </div>
          <div class="actions">
            <button type="submit">Dispatch Order to LogisOps</button>
          </div>
        </form>
      </div>
      <div class="card">
        <h2>Enterprise ERP & Telemetry Integrations</h2>
        <p style="font-size:13px;color:var(--muted);margin:0 0 10px;">Trigger live SAP S/4HANA bulk batches, stock updates, and cold-chain excursions into LogisOps.</p>
        <div class="actions">
          <button type="button" onclick="callApi('/api/push-erp-batch', { count: 30 })">Push 30-Order Async ERP Batch</button>
          <button type="button" class="secondary" onclick="callApi('/api/sync-inventory', {})">Sync Cold-Chain Stock</button>
          <button type="button" class="secondary" onclick="callApi('/api/report-exception', {})">Report Thermal Excursion</button>
          <button type="button" class="secondary" onclick="callApi('/api/sync-warehouse', {})">Sync New Warehouse</button>
        </div>
      </div>
    </section>
    <section class="card">
      <h2>Live LogisOps Integration Response</h2>
      <pre id="out">Ready. Click any action above or open the embedded LogisOps Support Widget in the bottom-right corner.</pre>
    </section>
  </main>
  <script>
    async function callApi(path, body) {
      const out = document.getElementById('out');
      out.textContent = 'Sending ' + path + ' ...';
      try {
        const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const json = await res.json();
        out.textContent = JSON.stringify(json, null, 2);
      } catch (err) {
        out.textContent = 'Error: ' + err.message;
      }
    }
    document.getElementById('orderForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      callApi('/api/place-order', {
        originCity: fd.get('originCity'),
        destinationCity: fd.get('destinationCity'),
        cargoDescription: fd.get('cargoDescription'),
        weightKg: Number(fd.get('weightKg')),
        quantity: Number(fd.get('quantity')),
        reefer: true,
      });
    });
  </script>
  ${widgetTag}
</body>
</html>`;
}

function renderAtlasHtml(cfg, logisopsUrl) {
  const widgetTag = cfg.siteKey
    ? `<script src="${logisopsUrl}/widget.js" data-site-key="${cfg.siteKey}" defer></script>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${cfg.name}</title>
  <style>
    :root { --bg: #f1f5f9; --card: #ffffff; --ink: #0f172a; --muted: #475569; --brand: ${cfg.brandColor}; --accent: ${cfg.accentColor}; --border: #cbd5e1; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--ink); }
    header { background: var(--brand); color: #fff; padding: 20px 32px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px; }
    header h1 { margin: 0; font-size: 20px; }
    header p { margin: 4px 0 0; font-size: 13px; opacity: 0.88; }
    .badge { background: rgba(56,189,248,0.22); color: #e0f2fe; padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    main { max-width: 1120px; margin: 24px auto; padding: 0 20px 60px; display: grid; gap: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
    .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
    .kpi span { display: block; font-size: 12px; color: var(--muted); }
    .kpi strong { font-size: 22px; color: var(--brand); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 18px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
    .card h2 { margin: 0 0 10px; font-size: 16px; }
    label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin: 8px 0 4px; }
    input, select { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 7px; font-size: 13px; }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    button { background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
    button.secondary { background: #334155; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px; border-radius: 10px; overflow: auto; max-height: 320px; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>${cfg.name}</h1>
      <p>${cfg.tagline} · Connected to LogisOps (${logisopsUrl})</p>
    </div>
    <span class="badge">ENTERPRISE 3PL · EDI X12 + CUSTOMS AIR/SEA</span>
  </header>
  <main>
    <section class="kpis">
      <div class="kpi"><span>Enterprise Scale</span><strong>520+ Staff</strong></div>
      <div class="kpi"><span>3PL Facilities</span><strong>10 Warehouses</strong></div>
      <div class="kpi"><span>Fleet Assets</span><strong>140 Vehicles</strong></div>
      <div class="kpi"><span>Monthly Volume</span><strong>18,000 Shipments</strong></div>
    </section>
    <section class="grid">
      <div class="card">
        <h2>Book International Multimodal Freight</h2>
        <form id="intlForm">
          <div class="row">
            <div><label>Origin Port / City</label><input name="originCity" value="Lagos" required /></div>
            <div><label>Destination Port / City</label><input name="destinationCity" value="London" required /></div>
          </div>
          <div class="row">
            <div><label>Mode</label><select name="preferredMode"><option value="AIR">AIR</option><option value="SEA">SEA</option><option value="ROAD">ROAD</option></select></div>
            <div><label>HS Code</label><input name="hsCode" value="8504.40" required /></div>
          </div>
          <label>Cargo Description</label>
          <input name="cargoDescription" value="Industrial Power Inverters (Palletized)" required />
          <div class="row">
            <div><label>Weight (kg)</label><input name="weightKg" type="number" value="1450" required /></div>
            <div><label>Incoterm</label><input name="incoterm" value="CIF" required /></div>
          </div>
          <div class="actions">
            <button type="submit">Submit International Booking</button>
          </div>
        </form>
      </div>
      <div class="card">
        <h2>EDI X12, CSV Manifest & External Intake</h2>
        <p style="font-size:13px;color:var(--muted);margin:0 0 10px;">Send real EDI X12 204/214 tenders, 25-row CSV freight manifests, or external API intake orders.</p>
        <div class="actions">
          <button type="button" onclick="callApi('/api/send-edi-204', {})">Send EDI X12 204 Tender</button>
          <button type="button" class="secondary" onclick="callApi('/api/send-edi-214', {})">Send EDI X12 214 Delay</button>
          <button type="button" class="secondary" onclick="callApi('/api/upload-csv-manifest', { count: 25 })">Upload 25-Row CSV Manifest</button>
          <button type="button" class="secondary" onclick="callApi('/api/external-intake', {})">External Intake API Order</button>
        </div>
      </div>
    </section>
    <section class="card">
      <h2>Live LogisOps Integration Response</h2>
      <pre id="out">Ready. Click any action above or open the embedded Atlas 3PL Support Widget in the bottom-right corner.</pre>
    </section>
  </main>
  <script>
    async function callApi(path, body) {
      const out = document.getElementById('out');
      out.textContent = 'Sending ' + path + ' ...';
      try {
        const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const json = await res.json();
        out.textContent = JSON.stringify(json, null, 2);
      } catch (err) {
        out.textContent = 'Error: ' + err.message;
      }
    }
    document.getElementById('intlForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      callApi('/api/place-international-order', {
        originCity: fd.get('originCity'),
        destinationCity: fd.get('destinationCity'),
        preferredMode: fd.get('preferredMode'),
        hsCode: fd.get('hsCode'),
        cargoDescription: fd.get('cargoDescription'),
        weightKg: Number(fd.get('weightKg')),
        incoterm: fd.get('incoterm'),
      });
    });
  </script>
  ${widgetTag}
</body>
</html>`;
}

function createMeridianServer(config) {
  const cfg = config.meridian;
  const origin = `http://127.0.0.1:${cfg.port}`;
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", origin);
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(renderMeridianHtml(cfg, config.logisopsUrl));
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, {
          ok: true,
          site: "meridian",
          name: cfg.name,
          origin,
          logisopsUrl: config.logisopsUrl,
          hasApiKey: Boolean(cfg.apiKey),
          hasSiteKey: Boolean(cfg.siteKey),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/place-order") {
        const body = await readJsonBody(req);
        const extRef = body.externalRef || `MRD-ORD-${randomUUID().slice(0, 8).toUpperCase()}`;
        const idemKey = body.idempotencyKey || `mrd-ord-${extRef}`;
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": idemKey,
          },
          body: JSON.stringify([
            {
              entityType: "ORDER",
              externalRef: extRef,
              customerName: body.customerName || "Meridian Hospital Network",
              originCity: body.originCity || "Lagos",
              destinationCity: body.destinationCity || "Abuja",
              cargoDescription: body.cargoDescription || "mRNA Vaccine Thermal Pallets (2-8C)",
              weightKg: Number(body.weightKg || 480),
              quantity: Number(body.quantity || 12),
              reefer: body.reefer !== false,
              hazmat: Boolean(body.hazmat),
              currency: "NGN",
            },
          ]),
        });
        return sendJson(res, out.status, { site: "meridian", externalRef: extRef, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/push-erp-batch") {
        const body = await readJsonBody(req);
        const count = Math.min(100, Math.max(11, Number(body.count || 30)));
        const batchTag = body.batchTag || randomUUID().slice(0, 6).toUpperCase();
        const records = Array.from({ length: count }, (_, i) => ({
          entityType: "ORDER",
          externalRef: `SAP-MRD-${batchTag}-${String(i + 1).padStart(3, "0")}`,
          customerName: `Meridian Clinic Branch ${(i % 5) + 1}`,
          originCity: "Lagos",
          destinationCity: i % 2 === 0 ? "Abuja" : "Port Harcourt",
          cargoDescription: `Cold-Chain Diagnostics Kit Batch #${i + 1}`,
          weightKg: 85 + (i % 6) * 20,
          quantity: 1,
          reefer: true,
        }));
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `mrd-batch-${batchTag}`,
          },
          body: JSON.stringify(records),
        });
        return sendJson(res, out.status, { site: "meridian", batchTag, sent: count, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/sync-inventory") {
        const body = await readJsonBody(req);
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `mrd-inv-${randomUUID().slice(0, 8)}`,
          },
          body: JSON.stringify([
            {
              entityType: "INVENTORY",
              warehouseCode: body.warehouseCode || "WH-MRD-LAG",
              sku: body.sku || "DEFAULT",
              onHand: Number(body.onHand || 240),
              reserved: Number(body.reserved || 0),
              notes: "SAP EWM Cold-Chain Stock Snapshot",
            },
          ]),
        });
        return sendJson(res, out.status, { site: "meridian", ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/report-exception") {
        const body = await readJsonBody(req);
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `mrd-exc-${randomUUID().slice(0, 8)}`,
          },
          body: JSON.stringify([
            {
              entityType: "EXCEPTION",
              shipmentRef: body.shipmentRef || null,
              severity: "HIGH",
              summary: body.summary || "Reefer thermal sensor excursion (+11.4C) on Lagos-Abuja corridor",
              notes: "IoT cold-chain logger alert from Meridian MedTech",
            },
          ]),
        });
        return sendJson(res, out.status, { site: "meridian", ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/sync-warehouse") {
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `mrd-wh-${randomUUID().slice(0, 8)}`,
          },
          body: JSON.stringify([
            {
              entityType: "WAREHOUSE",
              warehouseCode: `WH-MRD-${randomUUID().slice(0, 4).toUpperCase()}`,
              warehouseName: "Meridian Kano Cold Hub",
              originCity: "Kano",
              warehouseCountry: "NG",
              reefer: true,
              hazmat: true,
            },
          ]),
        });
        return sendJson(res, out.status, { site: "meridian", ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/widget-probe") {
        const body = await readJsonBody(req);
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/widget/chat`, {
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            siteKey: cfg.siteKey,
            sessionKey: body.sessionKey || `mrd-web-${randomUUID().slice(0, 6)}`,
            message: body.message || "What is the status of my shipments?",
            reference: body.reference || null,
          }),
        });
        return sendJson(res, out.status, { site: "meridian", origin, ...out });
      }
      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
}

function createAtlasServer(config) {
  const cfg = config.atlas;
  const origin = `http://127.0.0.1:${cfg.port}`;
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", origin);
    try {
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(renderAtlasHtml(cfg, config.logisopsUrl));
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return sendJson(res, 200, {
          ok: true,
          site: "atlas",
          name: cfg.name,
          origin,
          logisopsUrl: config.logisopsUrl,
          hasApiKey: Boolean(cfg.apiKey),
          hasSiteKey: Boolean(cfg.siteKey),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/place-international-order") {
        const body = await readJsonBody(req);
        const extRef = body.externalRef || `ATL-INTL-${randomUUID().slice(0, 8).toUpperCase()}`;
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": body.idempotencyKey || `atl-intl-${extRef}`,
          },
          body: JSON.stringify([
            {
              entityType: "ORDER",
              externalRef: extRef,
              customerName: body.customerName || "Atlas Industrial Client A",
              originCity: body.originCity || "Lagos",
              destinationCity: body.destinationCity || "London",
              preferredMode: body.preferredMode || "AIR",
              cargoDescription: body.cargoDescription || "Industrial Power Inverters (Palletized)",
              weightKg: Number(body.weightKg || 1450),
              quantity: Number(body.quantity || 10),
              hsCode: body.hsCode || "8504.40",
              incoterm: body.incoterm || "CIF",
              hazmat: Boolean(body.hazmat),
              reefer: Boolean(body.reefer),
              currency: "USD",
            },
          ]),
        });
        return sendJson(res, out.status, { site: "atlas", externalRef: extRef, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/send-edi-204") {
        const body = await readJsonBody(req);
        const ref = body.externalRef || `EDI204-${randomUUID().slice(0, 6).toUpperCase()}`;
        const edi204 = [
          "ISA*00*          *00*          *ZZ*ATLAS3PL       *ZZ*LOGISOPS       *261208*1200*U*00401*000000101*0*P*>~",
          "GS*SM*ATLAS3PL*LOGISOPS*20261208*1200*101*X*004010~",
          "ST*204*0001~",
          `B2**ATLS**${ref}**PP~`,
          "N1*SH*Atlas Lagos Consolidation DC~",
          "N4*Lagos*LA*100001*NG~",
          "N1*CN*Tema Port Distribution Terminal~",
          "N4*Tema*AA*00233*GH~",
          "L5*1*Industrial Switchgear Pallets~",
          "AT8*G*K*2200*8~",
          "SE*9*0001~",
          "GE*1*101~",
          "IEA*1*000000101~",
        ].join("\n");
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "text/plain",
            "Idempotency-Key": `atl-edi204-${ref}`,
          },
          body: edi204,
        });
        return sendJson(res, out.status, { site: "atlas", ediType: "204", externalRef: ref, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/send-edi-214") {
        const body = await readJsonBody(req);
        const shipRef = body.shipmentRef || "LG-00001";
        const edi214 = [
          "ISA*00*          *00*          *ZZ*ATLAS3PL       *ZZ*LOGISOPS       *261208*1215*U*00401*000000102*0*P*>~",
          "GS*QM*ATLAS3PL*LOGISOPS*20261208*1215*102*X*004010~",
          "ST*214*0002~",
          `B10*${shipRef}*${shipRef}*ATLS~`,
          "AT7*SD*BG***20261208*1215*UT~",
          "MS1*Seme Border*LA*NG~",
          "SE*5*0002~",
          "GE*1*102~",
          "IEA*1*000000102~",
        ].join("\n");
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "text/plain",
            "Idempotency-Key": `atl-edi214-${randomUUID().slice(0, 8)}`,
          },
          body: edi214,
        });
        return sendJson(res, out.status, { site: "atlas", ediType: "214", shipmentRef: shipRef, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/upload-csv-manifest") {
        const body = await readJsonBody(req);
        const count = Math.min(100, Math.max(11, Number(body.count || 25)));
        const tag = body.batchTag || randomUUID().slice(0, 6).toUpperCase();
        const header = "external_ref,customer_name,origin_city,destination_city,cargo_description,weight_kg,quantity,mode";
        const rows = Array.from({ length: count }, (_, i) =>
          `ATL-CSV-${tag}-${String(i + 1).padStart(3, "0")},Atlas Client ${(i % 4) + 1},Lagos,${i % 2 === 0 ? "Abuja" : "Accra"},3PL Palletized Hardware #${i + 1},${120 + i * 10},1,ROAD`,
        );
        const csv = [header, ...rows].join("\n");
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/v1/ingest`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "text/csv",
            "Idempotency-Key": `atl-csv-${tag}`,
          },
          body: csv,
        });
        return sendJson(res, out.status, { site: "atlas", batchTag: tag, sent: count, ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/external-intake") {
        const body = await readJsonBody(req);
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/intake/external`, {
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `atl-ext-${randomUUID().slice(0, 8)}`,
          },
          body: JSON.stringify({
            type: "order",
            message: body.message || "Urgent 3PL air charter 600kg server racks from Lagos to Accra",
            originCity: "Lagos",
            destinationCity: "Accra",
            cargoDescription: "Server racks",
            weightKg: 600,
            quantity: 4,
            preferredMode: "AIR",
            customerName: "Atlas Telecom Client",
          }),
        });
        return sendJson(res, out.status, { site: "atlas", ...out });
      }
      if (req.method === "POST" && url.pathname === "/api/widget-probe") {
        const body = await readJsonBody(req);
        const out = await forwardToLogisOps(`${config.logisopsUrl}/api/widget/chat`, {
          headers: {
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            siteKey: cfg.siteKey,
            sessionKey: body.sessionKey || `atl-web-${randomUUID().slice(0, 6)}`,
            message: body.message || "What is the status of my shipments?",
            reference: body.reference || null,
          }),
        });
        return sendJson(res, out.status, { site: "atlas", origin, ...out });
      }
      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });
}

const config = loadConfig();
const meridianServer = createMeridianServer(config);
const atlasServer = createAtlasServer(config);

meridianServer.listen(config.meridian.port, "127.0.0.1", () => {
  console.log(`[Demo Enterprise Site 1] ${config.meridian.name} ready on http://127.0.0.1:${config.meridian.port}`);
});

atlasServer.listen(config.atlas.port, "127.0.0.1", () => {
  console.log(`[Demo Enterprise Site 2] ${config.atlas.name} ready on http://127.0.0.1:${config.atlas.port}`);
});
