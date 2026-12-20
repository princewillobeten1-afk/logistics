import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Client } = pg;

const DATA_ROOT =
  process.env.LOGISTICS_KB_DIR ||
  "c:/Users/HomePC/teamwork_projects/logistics_data_extract/data/unified";

const MIN_CHUNK_LENGTH = 80;

function getDbUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envText = fs.readFileSync(path.resolve(".env"), "utf8");
  const match = envText.match(/^DATABASE_URL=(.+)$/m);
  if (!match) throw new Error("DATABASE_URL not found in environment or .env");
  return match[1].trim().replace(/^['"]|['"]$/g, "");
}

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

async function main() {
  const u = new URL(getDbUrl());
  u.searchParams.delete("sslmode");
  const client = new Client({
    connectionString: u.toString(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    // 1. Apply migration 039 idempotently
    const migrationSql = fs.readFileSync(
      path.resolve("migrations/039_logistics_knowledge_base.sql"),
      "utf8",
    );
    await client.query(migrationSql);
    console.log("Migration 039 applied.");

    // 2. Ingest cleaned high-signal knowledge chunks (>= 80 chars)
    const corpusRaw = fs
      .readFileSync(path.join(DATA_ROOT, "logistics_knowledge_corpus.jsonl"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    const cleanChunks = corpusRaw.filter(
      (c) => typeof c.text === "string" && c.text.trim().length >= MIN_CHUNK_LENGTH,
    );
    const droppedChunks = corpusRaw.length - cleanChunks.length;

    await client.query("TRUNCATE TABLE public.kb_knowledge_chunks");
    const CHUNK_BATCH = 200;
    for (let i = 0; i < cleanChunks.length; i += CHUNK_BATCH) {
      const batch = cleanChunks.slice(i, i + CHUNK_BATCH);
      const values = [];
      const placeholders = batch.map((r, idx) => {
        const base = idx * 8;
        values.push(
          r.doc_id,
          r.source_id || "unknown",
          r.source_type || null,
          r.provider || "Unknown",
          r.logistics_subdomain || "supply_chain",
          r.heading || "",
          r.text.trim(),
          r.origin_url || null,
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8})`;
      });
      await client.query(
        `INSERT INTO public.kb_knowledge_chunks
           (doc_id, source_id, source_type, provider, logistics_subdomain, heading, text, origin_url)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (doc_id) DO NOTHING`,
        values,
      );
    }
    console.log(
      `Ingested ${cleanChunks.length} clean knowledge chunks (dropped ${droppedChunks} noisy <${MIN_CHUNK_LENGTH}-char stubs).`,
    );

    // 3. Ingest glossary & UN Comtrade HS terms
    const glossaryRaw = fs
      .readFileSync(path.join(DATA_ROOT, "logistics_glossary.jsonl"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    await client.query("TRUNCATE TABLE public.kb_glossary_terms RESTART IDENTITY");
    for (let i = 0; i < glossaryRaw.length; i += CHUNK_BATCH) {
      const batch = glossaryRaw.slice(i, i + CHUNK_BATCH);
      const values = [];
      const placeholders = batch.map((r, idx) => {
        const base = idx * 6;
        values.push(
          String(r.term || "").trim(),
          String(r.definition || "").trim(),
          r.source_id || null,
          r.provider || "Unknown",
          r.logistics_subdomain || "trade_customs",
          r.origin_url || null,
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6})`;
      });
      await client.query(
        `INSERT INTO public.kb_glossary_terms
           (term, definition, source_id, provider, logistics_subdomain, origin_url)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (term) DO NOTHING`,
        values,
      );
    }
    console.log(`Ingested ${glossaryRaw.length} glossary / UN Comtrade HS terms.`);

    // 4. Ingest trade & port metrics (16,785 rows)
    const csvLines = fs
      .readFileSync(path.join(DATA_ROOT, "trade_and_port_metrics.csv"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    const metricRows = csvLines.slice(1).map(parseCsvLine).filter((cols) => cols.length >= 8);
    await client.query("TRUNCATE TABLE public.kb_trade_port_metrics RESTART IDENTITY");
    const METRIC_BATCH = 500;
    let insertedMetrics = 0;
    for (let i = 0; i < metricRows.length; i += METRIC_BATCH) {
      const batch = metricRows.slice(i, i + METRIC_BATCH);
      const values = [];
      const placeholders = batch.map((cols, idx) => {
        const base = idx * 8;
        const numVal = Number(cols[6]);
        values.push(
          cols[0],
          cols[1],
          cols[2],
          cols[3],
          cols[4],
          cols[5],
          Number.isFinite(numVal) ? numVal : null,
          cols[7] || null,
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8})`;
      });
      const res = await client.query(
        `INSERT INTO public.kb_trade_port_metrics
           (source_id, entity_code, entity_name, logistics_subdomain, metric_name, period, value, unit)
         VALUES ${placeholders.join(",")}
         ON CONFLICT (source_id, entity_code, metric_name, period) DO NOTHING`,
        values,
      );
      insertedMetrics += res.rowCount ?? 0;
    }
    console.log(`Ingested ${insertedMetrics} IMF PortWatch & World Bank trade/port metrics.`);

    // 5. Ingest carrier service profiles (15 providers)
    const carrierJson = JSON.parse(
      fs.readFileSync(path.join(DATA_ROOT, "carrier_service_profiles.json"), "utf8"),
    );
    const profiles = carrierJson.records || [];
    await client.query("TRUNCATE TABLE public.kb_carrier_profiles");
    for (const p of profiles) {
      await client.query(
        `INSERT INTO public.kb_carrier_profiles
           (provider, source_ids, subdomains, capabilities, api_documentation_available,
            resource_count, resource_titles, origin_urls, summary)
         VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb,$5,$6,$7::jsonb,$8::jsonb,$9)
         ON CONFLICT (provider) DO NOTHING`,
        [
          p.provider,
          JSON.stringify(p.source_ids || []),
          JSON.stringify(p.subdomains || []),
          JSON.stringify(p.capabilities || []),
          Boolean(p.api_documentation_available),
          Number(p.resource_count || 0),
          JSON.stringify(p.resource_titles || []),
          JSON.stringify(p.origin_urls || []),
          p.summary || null,
        ],
      );
    }
    console.log(`Ingested ${profiles.length} global carrier service profiles.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Ingestion failed:", err.message);
  process.exit(1);
});
