-- 035_tier1_enterprise_scale.sql
-- Tier-1 Enterprise Scale & Live Integrations:
--   1. worker_heartbeats (24/7 Python background worker liveness & sweep telemetry)
--   2. workspace_subscriptions (Dual Paystack + Stripe SaaS billing & 14-day trial)
--   3. workspace_external_credentials (Encrypted per-workspace API keys vault)
--   4. edi_transactions (ASC X12 204/214/210/856/940/945 parser/generator audit log)
--   5. invoices payment_link_url & payment_link_provider columns

-- 1. Python Background Worker Heartbeats (platform-level operational table)
CREATE TABLE IF NOT EXISTS public.worker_heartbeats (
    worker_id       TEXT PRIMARY KEY,
    hostname        TEXT,
    concurrency     INTEGER     NOT NULL DEFAULT 4,
    jobs_processed  BIGINT      NOT NULL DEFAULT 0,
    last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_sweep_at   TIMESTAMPTZ,
    metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. SaaS Workspace Subscriptions (Paystack + Stripe + 14-day Trial)
CREATE TABLE IF NOT EXISTS public.workspace_subscriptions (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                   UUID        NOT NULL UNIQUE REFERENCES public.organisations(id) ON DELETE CASCADE
                             DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    plan_tier                TEXT        NOT NULL DEFAULT 'STARTER'
                             CHECK (plan_tier IN ('STARTER', 'GROWTH', 'ENTERPRISE')),
    status                   TEXT        NOT NULL DEFAULT 'TRIALING'
                             CHECK (status IN ('TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED')),
    provider                 TEXT        NOT NULL DEFAULT 'MANUAL'
                             CHECK (provider IN ('PAYSTACK', 'STRIPE', 'MANUAL')),
    billing_currency         CHAR(3)     NOT NULL DEFAULT 'USD',
    provider_customer_id     TEXT,
    provider_subscription_id TEXT,
    trial_ends_at            TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '14 days'),
    current_period_end       TIMESTAMPTZ,
    monthly_shipment_limit   INTEGER     NOT NULL DEFAULT 250,
    seat_limit               INTEGER     NOT NULL DEFAULT 5,
    ai_run_limit             INTEGER     NOT NULL DEFAULT 1000,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS workspace_subscriptions_updated_at ON public.workspace_subscriptions;
CREATE TRIGGER workspace_subscriptions_updated_at
    BEFORE UPDATE ON public.workspace_subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS workspace_subscriptions_immutable_org_id ON public.workspace_subscriptions;
CREATE TRIGGER workspace_subscriptions_immutable_org_id
    BEFORE UPDATE ON public.workspace_subscriptions
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.workspace_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_subscriptions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.workspace_subscriptions;
CREATE POLICY tenant_isolation ON public.workspace_subscriptions
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 3. Encrypted Per-Workspace External API Credentials Vault
CREATE TABLE IF NOT EXISTS public.workspace_external_credentials (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                        DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    provider            TEXT        NOT NULL
                        CHECK (provider IN ('FMCSA', 'EASYPOST', 'TERMINAL_AFRICA', 'SAMSARA', 'MOTIVE', 'PAYSTACK', 'STRIPE')),
    mode                TEXT        NOT NULL DEFAULT 'SANDBOX'
                        CHECK (mode IN ('SANDBOX', 'LIVE')),
    credentials_sealed  TEXT        NOT NULL,
    key_hint            TEXT,
    metadata            JSONB       NOT NULL DEFAULT '{}'::jsonb,
    last_tested_at      TIMESTAMPTZ,
    last_status         TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, provider)
);

DROP TRIGGER IF EXISTS workspace_external_credentials_updated_at ON public.workspace_external_credentials;
CREATE TRIGGER workspace_external_credentials_updated_at
    BEFORE UPDATE ON public.workspace_external_credentials
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS workspace_external_credentials_immutable_org_id ON public.workspace_external_credentials;
CREATE TRIGGER workspace_external_credentials_immutable_org_id
    BEFORE UPDATE ON public.workspace_external_credentials
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.workspace_external_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_external_credentials FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.workspace_external_credentials;
CREATE POLICY tenant_isolation ON public.workspace_external_credentials
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 4. ASC X12 EDI Transaction Log
CREATE TABLE IF NOT EXISTS public.edi_transactions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                    DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    direction       TEXT        NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
    transaction_set TEXT        NOT NULL CHECK (transaction_set IN ('204', '214', '210', '856', '940', '945')),
    control_number  TEXT,
    partner_id      TEXT,
    shipment_id     UUID        REFERENCES public.shipments(id) ON DELETE SET NULL,
    shipment_ref    TEXT,
    raw_x12         TEXT        NOT NULL,
    parsed_json     JSONB       NOT NULL DEFAULT '{}'::jsonb,
    status          TEXT        NOT NULL DEFAULT 'PROCESSED'
                    CHECK (status IN ('PROCESSED', 'GENERATED', 'ERROR')),
    error_message   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS edi_transactions_org_created_idx
    ON public.edi_transactions (org_id, created_at DESC);

DROP TRIGGER IF EXISTS edi_transactions_immutable_org_id ON public.edi_transactions;
CREATE TRIGGER edi_transactions_immutable_org_id
    BEFORE UPDATE ON public.edi_transactions
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.edi_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edi_transactions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.edi_transactions;
CREATE POLICY tenant_isolation ON public.edi_transactions
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 5. AR Invoice Payment Link columns
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS payment_link_url      TEXT,
    ADD COLUMN IF NOT EXISTS payment_link_provider TEXT;

-- 6. Lock down PostgREST exposed roles & grant DML to logistics_app
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE
            public.worker_heartbeats,
            public.workspace_subscriptions,
            public.workspace_external_credentials,
            public.edi_transactions
        FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
            public.worker_heartbeats,
            public.workspace_subscriptions,
            public.workspace_external_credentials,
            public.edi_transactions
        TO logistics_app;
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('035_tier1_enterprise_scale')
    ON CONFLICT (version) DO NOTHING;
