-- 039_logistics_knowledge_base.sql
-- Shared read-only logistics knowledge base & quantitative global trade intelligence
-- sourced from IMF PortWatch, World Bank LPI/TEU/Tariffs, UN Comtrade HS definitions,
-- and verified carrier/3PL operational documentation.

-- 1. High-signal operational knowledge chunks (filtered >= 80 chars, FTS GIN indexed)
CREATE TABLE IF NOT EXISTS public.kb_knowledge_chunks (
    doc_id              TEXT PRIMARY KEY,
    source_id           TEXT NOT NULL,
    source_type         TEXT,
    provider            TEXT NOT NULL,
    logistics_subdomain TEXT NOT NULL,
    heading             TEXT NOT NULL,
    text                TEXT NOT NULL,
    origin_url          TEXT,
    search_tsv          TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(heading, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(provider, '')), 'B') ||
        setweight(to_tsvector('english', coalesce(text, '')), 'C')
    ) STORED,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kb_knowledge_chunks_tsv_idx
    ON public.kb_knowledge_chunks USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS kb_knowledge_chunks_subdomain_idx
    ON public.kb_knowledge_chunks (logistics_subdomain, provider);

-- 2. Logistics Glossary & UN Comtrade HS Commodity Definitions (705 unique terms)
CREATE TABLE IF NOT EXISTS public.kb_glossary_terms (
    id                  BIGSERIAL PRIMARY KEY,
    term                TEXT NOT NULL UNIQUE,
    definition          TEXT NOT NULL,
    source_id           TEXT,
    provider            TEXT NOT NULL,
    logistics_subdomain TEXT NOT NULL,
    origin_url          TEXT,
    search_tsv          TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce(term, '')), 'A') ||
        setweight(to_tsvector('english', coalesce(definition, '')), 'B')
    ) STORED,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS kb_glossary_terms_tsv_idx
    ON public.kb_glossary_terms USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS kb_glossary_terms_lower_term_idx
    ON public.kb_glossary_terms (lower(term));

-- 3. IMF PortWatch & World Bank LPI / TEU / Tariff / Chokepoint Metrics (16,785 rows)
CREATE TABLE IF NOT EXISTS public.kb_trade_port_metrics (
    id                  BIGSERIAL PRIMARY KEY,
    source_id           TEXT NOT NULL,
    entity_code         TEXT NOT NULL,
    entity_name         TEXT NOT NULL,
    logistics_subdomain TEXT NOT NULL,
    metric_name         TEXT NOT NULL,
    period              TEXT NOT NULL,
    value               DOUBLE PRECISION,
    unit                TEXT,
    UNIQUE (source_id, entity_code, metric_name, period)
);

CREATE INDEX IF NOT EXISTS kb_trade_port_metrics_entity_idx
    ON public.kb_trade_port_metrics (lower(entity_name), metric_name, period DESC);
CREATE INDEX IF NOT EXISTS kb_trade_port_metrics_code_idx
    ON public.kb_trade_port_metrics (upper(entity_code), metric_name, period DESC);
CREATE INDEX IF NOT EXISTS kb_trade_port_metrics_source_idx
    ON public.kb_trade_port_metrics (source_id, period DESC);

-- 4. Global Carrier & Logistics Tech Service Profiles (15 major providers)
CREATE TABLE IF NOT EXISTS public.kb_carrier_profiles (
    provider                    TEXT PRIMARY KEY,
    source_ids                  JSONB NOT NULL DEFAULT '[]'::jsonb,
    subdomains                  JSONB NOT NULL DEFAULT '[]'::jsonb,
    capabilities                JSONB NOT NULL DEFAULT '[]'::jsonb,
    api_documentation_available BOOLEAN NOT NULL DEFAULT false,
    resource_count              INTEGER NOT NULL DEFAULT 0,
    resource_titles             JSONB NOT NULL DEFAULT '[]'::jsonb,
    origin_urls                 JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary                     TEXT
);

-- Shared public reference data: read-only SELECT access for logistics_app (no RLS restriction)
ALTER TABLE public.kb_knowledge_chunks DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_glossary_terms DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_trade_port_metrics DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.kb_carrier_profiles DISABLE ROW LEVEL SECURITY;

GRANT SELECT ON
    public.kb_knowledge_chunks,
    public.kb_glossary_terms,
    public.kb_trade_port_metrics,
    public.kb_carrier_profiles
TO logistics_app;
