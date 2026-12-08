# Demo Large Enterprise Sites (LogisOps Integration Testbed)

Two self-contained demo enterprise websites that integrate live with LogisOps Control Tower via `/widget.js`, `/api/widget/chat`, `/api/v1/ingest` (JSON, CSV, EDI X12 204/214, async batches), and `/api/intake/external`:

1. **Meridian Global MedTech & Pharma (`http://127.0.0.1:4101`)** — Cold-chain pharma B2B portal (`SAP S/4HANA` style 30-order ERP batches, inventory sync, thermal excursion exception reports, embedded support widget).
2. **Atlas Continental 3PL & International Freight (`http://127.0.0.1:4102`)** — Multi-client 3PL & international air/sea freight portal (HS codes, Incoterms, EDI X12 `204`/`214`, 25-row CSV manifests, external intake API, embedded support widget).

## Running Locally

1. Start LogisOps (`npm run dev` on `:3000` or `NODE_ENV=production node server.ts` on `:3100`).
2. Populate `demo-enterprise-sites/runtime-config.json` (or run the provisioning/test runner) with each workspace's Connector `apiKey` and Widget `siteKey`.
3. Start both enterprise sites:
   ```powershell
   node demo-enterprise-sites/server.mjs
   ```
4. Open `http://127.0.0.1:4101` (Meridian) and `http://127.0.0.1:4102` (Atlas) in your browser.
