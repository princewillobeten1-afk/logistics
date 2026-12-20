import { isUsingLocalStore, query } from "@/lib/db";

export interface KnowledgeChunkHit {
  doc_id: string;
  provider: string;
  logistics_subdomain: string;
  heading: string;
  text: string;
  origin_url: string | null;
  rank: number;
}

export interface GlossaryTermHit {
  term: string;
  definition: string;
  provider: string;
  logistics_subdomain: string;
  origin_url: string | null;
}

export interface TradePortMetricRow {
  source_id: string;
  entity_code: string;
  entity_name: string;
  metric_name: string;
  period: string;
  value: number | null;
  unit: string | null;
}

export interface CountryPortIntelligence {
  query: string;
  matchedEntity: string | null;
  lpiOverall: { value: number; period: string } | null;
  lpiCustoms: { value: number; period: string } | null;
  lpiTimeliness: { value: number; period: string } | null;
  lpiInfrastructure: { value: number; period: string } | null;
  appliedTariffMeanPct: { value: number; period: string } | null;
  containerPortTrafficTeu: { value: number; period: string } | null;
  airFreightMtKm: { value: number; period: string } | null;
  linerShippingConnectivity: { value: number; period: string } | null;
  portWatchHighlights: Array<{
    entityName: string;
    metric: string;
    value: number;
    unit: string | null;
    period: string;
  }>;
  riskSummary: string[];
}

export interface CarrierServiceProfile {
  provider: string;
  subdomains: string[];
  capabilities: string[];
  api_documentation_available: boolean;
  resource_count: number;
  resource_titles: string[];
  origin_urls: string[];
  summary: string | null;
}

/**
 * Pure risk-summary generator for Country LPI, Applied Tariff & Port Traffic (testable without DB).
 */
export function summarizeTradeIntelligenceRisks(
  intel: Omit<CountryPortIntelligence, "riskSummary">,
): string[] {
  const notes: string[] = [];
  if (intel.lpiCustoms && intel.lpiCustoms.value < 2.8) {
    notes.push(
      `Elevated customs clearance friction: World Bank LPI Customs score is ${intel.lpiCustoms.value.toFixed(2)}/5.0 (${intel.lpiCustoms.period}). Pre-validate HS codes, Commercial Invoice, and Certificate of Origin early.`,
    );
  } else if (intel.lpiCustoms && intel.lpiCustoms.value >= 3.8) {
    notes.push(
      `Strong customs clearance efficiency (World Bank LPI Customs ${intel.lpiCustoms.value.toFixed(2)}/5.0, ${intel.lpiCustoms.period}).`,
    );
  }

  if (intel.lpiTimeliness && intel.lpiTimeliness.value < 3.0) {
    notes.push(
      `Schedule variability warning: World Bank LPI Timeliness is ${intel.lpiTimeliness.value.toFixed(2)}/5.0 (${intel.lpiTimeliness.period}). Add transit buffer before customer SLA commitments.`,
    );
  }

  if (intel.appliedTariffMeanPct && intel.appliedTariffMeanPct.value >= 10) {
    notes.push(
      `High import duty environment: applied weighted-mean tariff is ${intel.appliedTariffMeanPct.value.toFixed(2)}% (${intel.appliedTariffMeanPct.period}). Confirm Incoterms (avoid unplanned DDP liability).`,
    );
  }

  if (intel.containerPortTrafficTeu) {
    notes.push(
      `Annual container port throughput: ${Math.round(intel.containerPortTrafficTeu.value).toLocaleString()} TEU (${intel.containerPortTrafficTeu.period}).`,
    );
  }

  return notes;
}

/**
 * Full-text search across the cleaned operational logistics knowledge corpus (PostgreSQL FTS GIN).
 */
export async function searchLogisticsKnowledge(
  searchQuery: string,
  options?: { subdomain?: string; provider?: string; limit?: number },
): Promise<KnowledgeChunkHit[]> {
  const clean = searchQuery.trim();
  if (!clean || isUsingLocalStore()) return [];
  const limit = Math.min(10, Math.max(1, options?.limit ?? 5));

  try {
    const params: unknown[] = [clean];
    const filters: string[] = ["search_tsv @@ websearch_to_tsquery('english', $1)"];
    if (options?.subdomain?.trim()) {
      params.push(options.subdomain.trim());
      filters.push(`logistics_subdomain = $${params.length}`);
    }
    if (options?.provider?.trim()) {
      params.push(options.provider.trim());
      filters.push(`lower(provider) = lower($${params.length})`);
    }
    params.push(limit);

    return await query<KnowledgeChunkHit>(
      `SELECT doc_id, provider, logistics_subdomain, heading, text, origin_url,
              ts_rank(search_tsv, websearch_to_tsquery('english', $1))::float AS rank
         FROM public.kb_knowledge_chunks
        WHERE ${filters.join(" AND ")}
        ORDER BY rank DESC
        LIMIT $${params.length}`,
      params,
    );
  } catch {
    return [];
  }
}

/**
 * Exact + full-text lookup across 705 unique glossary & UN Comtrade HS commodity definitions.
 */
export async function lookupGlossaryTerm(
  termOrQuery: string,
  limit = 5,
): Promise<GlossaryTermHit[]> {
  const clean = termOrQuery.trim();
  if (!clean || isUsingLocalStore()) return [];
  const capped = Math.min(15, Math.max(1, limit));

  try {
    const rows = await query<GlossaryTermHit>(
      `SELECT term, definition, provider, logistics_subdomain, origin_url
         FROM public.kb_glossary_terms
        WHERE lower(term) = lower($1)
           OR lower(term) LIKE lower($2)
           OR search_tsv @@ websearch_to_tsquery('english', $1)
        ORDER BY
          CASE WHEN lower(term) = lower($1) THEN 0
               WHEN lower(term) LIKE lower($2) THEN 1
               ELSE 2 END,
          ts_rank(search_tsv, websearch_to_tsquery('english', $1)) DESC
        LIMIT $3`,
      [clean, `%${clean}%`, capped],
    );
    return rows;
  } catch {
    return [];
  }
}

/**
 * Queries real World Bank LPI, Applied Tariff, TEU Traffic, and IMF PortWatch metrics
 * for any country, port, or maritime chokepoint (e.g., "Nigeria", "United States", "Suez").
 */
export async function getCountryAndPortIntelligence(
  countryOrPort: string,
): Promise<CountryPortIntelligence> {
  const clean = countryOrPort.trim();
  const empty: CountryPortIntelligence = {
    query: clean,
    matchedEntity: null,
    lpiOverall: null,
    lpiCustoms: null,
    lpiTimeliness: null,
    lpiInfrastructure: null,
    appliedTariffMeanPct: null,
    containerPortTrafficTeu: null,
    airFreightMtKm: null,
    linerShippingConnectivity: null,
    portWatchHighlights: [],
    riskSummary: [],
  };
  if (!clean || isUsingLocalStore()) return empty;

  try {
    const rows = await query<TradePortMetricRow>(
      `SELECT DISTINCT ON (source_id, entity_name, metric_name)
              source_id, entity_code, entity_name, metric_name, period, value, unit
         FROM public.kb_trade_port_metrics
        WHERE lower(entity_name) = lower($1)
           OR upper(entity_code) = upper($1)
           OR lower(entity_name) LIKE lower($2)
        ORDER BY source_id, entity_name, metric_name, period DESC
        LIMIT 40`,
      [clean, `%${clean}%`],
    );

    if (rows.length === 0) return empty;

    const pick = (metric: string) => {
      const hit = rows.find(
        (r) => r.metric_name === metric && typeof r.value === "number" && Number.isFinite(r.value),
      );
      return hit ? { value: hit.value as number, period: hit.period } : null;
    };

    const portWatchHighlights = rows
      .filter(
        (r) =>
          (r.source_id === "imf_portwatch_ports" || r.source_id === "imf_portwatch_chokepoints") &&
          typeof r.value === "number",
      )
      .slice(0, 6)
      .map((r) => ({
        entityName: r.entity_name,
        metric: r.metric_name,
        value: r.value as number,
        unit: r.unit,
        period: r.period,
      }));

    const base: Omit<CountryPortIntelligence, "riskSummary"> = {
      query: clean,
      matchedEntity: rows[0].entity_name,
      lpiOverall: pick("LP.LPI.OVRL.XQ"),
      lpiCustoms: pick("LP.LPI.CUST.XQ"),
      lpiTimeliness: pick("LP.LPI.TIME.XQ"),
      lpiInfrastructure: pick("LP.LPI.INFR.XQ"),
      appliedTariffMeanPct: pick("TM.TAX.MRCH.WM.AR.ZS"),
      containerPortTrafficTeu: pick("IS.SHP.GOOD.TU"),
      airFreightMtKm: pick("IS.AIR.GOOD.MT.K1"),
      linerShippingConnectivity: pick("IS.SHP.GCNW.XQ"),
      portWatchHighlights,
    };

    return {
      ...base,
      riskSummary: summarizeTradeIntelligenceRisks(base),
    };
  } catch {
    return empty;
  }
}

export async function lookupCarrierServiceProfiles(
  filter?: string,
): Promise<CarrierServiceProfile[]> {
  if (isUsingLocalStore()) return [];
  try {
    if (filter?.trim()) {
      const q = `%${filter.trim()}%`;
      return await query<CarrierServiceProfile>(
        `SELECT provider, subdomains, capabilities, api_documentation_available,
                resource_count, resource_titles, origin_urls, summary
           FROM public.kb_carrier_profiles
          WHERE lower(provider) LIKE lower($1)
             OR capabilities::text ILIKE $1
             OR subdomains::text ILIKE $1
          ORDER BY resource_count DESC
          LIMIT 10`,
        [q],
      );
    }
    return await query<CarrierServiceProfile>(
      `SELECT provider, subdomains, capabilities, api_documentation_available,
              resource_count, resource_titles, origin_urls, summary
         FROM public.kb_carrier_profiles
        ORDER BY resource_count DESC
        LIMIT 20`,
      [],
    );
  } catch {
    return [];
  }
}
