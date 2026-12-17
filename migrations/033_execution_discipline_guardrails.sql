-- 033_execution_discipline_guardrails.sql
-- Execution Discipline & Profit Protection Guardrails:
--   1. True 3-Way FAP Match + Payout Block (invoices)
--   2. Port Cutoff Countdown Engine (shipment_cutoffs)
--   3. Anti-Double-Brokering Guardrails (carriers KYC/COI/bank lock, carrier_fraud_events, pickup OTP)
--   4. Warehouse Bins, Wave Picking & Pick-Path Ordering (warehouse_bins, pick_waves)
--   5. Backhaul Matching & Empty-Mile Savings (backhaul_matches)

-- 1. True 3-Way FAP Match + Duplicate/Payout Hold on invoices
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS match_status           TEXT        NOT NULL DEFAULT 'PENDING'
        CHECK (match_status IN ('PENDING', 'MATCHED', 'VARIANCE', 'MISSING_POD', 'DUPLICATE', 'OVERRIDE_APPROVED')),
    ADD COLUMN IF NOT EXISTS pod_verified           BOOLEAN     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS bol_verified           BOOLEAN     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS rate_verified          BOOLEAN     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS payout_hold_reason     TEXT,
    ADD COLUMN IF NOT EXISTS approved_for_payout_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS approved_for_payout_by UUID        REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS override_reason        TEXT;

CREATE INDEX IF NOT EXISTS invoices_org_match_idx
    ON public.invoices (org_id, direction, match_status);

-- 2. Port & Documentation Cutoff Countdowns
CREATE TABLE IF NOT EXISTS public.shipment_cutoffs (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                   DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id    UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    kind           TEXT        NOT NULL
                   CHECK (kind IN ('VGM', 'SI', 'AES_EEI', 'CUSTOMS', 'CY_ERD', 'DOC_CUTOFF', 'GATE_IN')),
    label          TEXT,
    due_at         TIMESTAMPTZ NOT NULL,
    completed_at   TIMESTAMPTZ,
    completed_by   UUID        REFERENCES public.users(id) ON DELETE SET NULL,
    required_docs  TEXT[]      NOT NULL DEFAULT ARRAY[]::TEXT[],
    notes          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shipment_cutoffs_org_due_idx
    ON public.shipment_cutoffs (org_id, due_at ASC)
    WHERE completed_at IS NULL;
CREATE INDEX IF NOT EXISTS shipment_cutoffs_shipment_idx
    ON public.shipment_cutoffs (shipment_id, due_at ASC);

DROP TRIGGER IF EXISTS shipment_cutoffs_updated_at ON public.shipment_cutoffs;
CREATE TRIGGER shipment_cutoffs_updated_at
    BEFORE UPDATE ON public.shipment_cutoffs
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS shipment_cutoffs_immutable_org_id ON public.shipment_cutoffs;
CREATE TRIGGER shipment_cutoffs_immutable_org_id
    BEFORE UPDATE ON public.shipment_cutoffs
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.shipment_cutoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shipment_cutoffs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.shipment_cutoffs;
CREATE POLICY tenant_isolation ON public.shipment_cutoffs
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 3. Anti-Double-Brokering Guardrails on carriers & driver_trip_tokens
ALTER TABLE public.carriers
    ADD COLUMN IF NOT EXISTS mc_number                TEXT,
    ADD COLUMN IF NOT EXISTS dot_number               TEXT,
    ADD COLUMN IF NOT EXISTS authority_type           TEXT        NOT NULL DEFAULT 'MOTOR_CARRIER'
        CHECK (authority_type IN ('MOTOR_CARRIER', 'BROKER', 'FREIGHT_FORWARDER', 'COURIER')),
    ADD COLUMN IF NOT EXISTS authority_status         TEXT        NOT NULL DEFAULT 'UNVERIFIED'
        CHECK (authority_status IN ('UNVERIFIED', 'VERIFIED', 'SUSPENDED', 'REVOKED')),
    ADD COLUMN IF NOT EXISTS coi_expires_at           TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verified_email_domain    TEXT,
    ADD COLUMN IF NOT EXISTS bank_account_last4       TEXT,
    ADD COLUMN IF NOT EXISTS bank_change_locked_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS risk_score               INTEGER     NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS fraud_flags              JSONB       NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.carrier_fraud_events (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                 DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    carrier_id   UUID        NOT NULL REFERENCES public.carriers(id) ON DELETE CASCADE,
    shipment_id  UUID        REFERENCES public.shipments(id) ON DELETE SET NULL,
    severity     TEXT        NOT NULL DEFAULT 'HIGH'
                 CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    kind         TEXT        NOT NULL,
    detail       TEXT        NOT NULL,
    resolved_at  TIMESTAMPTZ,
    resolved_by  UUID        REFERENCES public.users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS carrier_fraud_events_org_created_idx
    ON public.carrier_fraud_events (org_id, created_at DESC);

DROP TRIGGER IF EXISTS carrier_fraud_events_immutable_org_id ON public.carrier_fraud_events;
CREATE TRIGGER carrier_fraud_events_immutable_org_id
    BEFORE UPDATE ON public.carrier_fraud_events
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.carrier_fraud_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carrier_fraud_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.carrier_fraud_events;
CREATE POLICY tenant_isolation ON public.carrier_fraud_events
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

ALTER TABLE public.driver_trip_tokens
    ADD COLUMN IF NOT EXISTS pickup_otp_hash     TEXT,
    ADD COLUMN IF NOT EXISTS pickup_otp_required BOOLEAN     NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS pickup_verified_at  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS pickup_lat          NUMERIC(9, 6),
    ADD COLUMN IF NOT EXISTS pickup_lng          NUMERIC(9, 6);

-- 4. Warehouse Bins & Wave Picking (Pick-Path Optimization)
CREATE TABLE IF NOT EXISTS public.warehouse_bins (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                   DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    warehouse_id   UUID        NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
    code           TEXT        NOT NULL,
    zone           TEXT        NOT NULL DEFAULT 'A',
    aisle          INTEGER     NOT NULL DEFAULT 1,
    rack           INTEGER     NOT NULL DEFAULT 1,
    level          INTEGER     NOT NULL DEFAULT 1,
    pick_sequence  INTEGER     NOT NULL DEFAULT 0,
    velocity_class TEXT        NOT NULL DEFAULT 'B'
                   CHECK (velocity_class IN ('A', 'B', 'C')),
    sku            TEXT,
    qty_on_hand    INTEGER     NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, warehouse_id, code)
);

CREATE INDEX IF NOT EXISTS warehouse_bins_org_wh_seq_idx
    ON public.warehouse_bins (org_id, warehouse_id, zone, aisle, rack, level);

DROP TRIGGER IF EXISTS warehouse_bins_updated_at ON public.warehouse_bins;
CREATE TRIGGER warehouse_bins_updated_at
    BEFORE UPDATE ON public.warehouse_bins
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS warehouse_bins_immutable_org_id ON public.warehouse_bins;
CREATE TRIGGER warehouse_bins_immutable_org_id
    BEFORE UPDATE ON public.warehouse_bins
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.warehouse_bins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.warehouse_bins FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.warehouse_bins;
CREATE POLICY tenant_isolation ON public.warehouse_bins
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

CREATE TABLE IF NOT EXISTS public.pick_waves (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id            UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                      DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    warehouse_id      UUID        NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
    wave_number       TEXT        NOT NULL,
    status            TEXT        NOT NULL DEFAULT 'OPEN'
                      CHECK (status IN ('OPEN', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    shipment_refs     TEXT[]      NOT NULL DEFAULT ARRAY[]::TEXT[],
    stops             JSONB       NOT NULL DEFAULT '[]'::jsonb,
    assigned_to       TEXT,
    naive_walk_m      INTEGER     NOT NULL DEFAULT 0,
    optimized_walk_m  INTEGER     NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS pick_waves_org_created_idx
    ON public.pick_waves (org_id, created_at DESC);

DROP TRIGGER IF EXISTS pick_waves_immutable_org_id ON public.pick_waves;
CREATE TRIGGER pick_waves_immutable_org_id
    BEFORE UPDATE ON public.pick_waves
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.pick_waves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pick_waves FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.pick_waves;
CREATE POLICY tenant_isolation ON public.pick_waves
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 5. Saved Backhaul Matches (Empty-Mile Reduction)
CREATE TABLE IF NOT EXISTS public.backhaul_matches (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id               UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                         DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    inbound_shipment_id  UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    outbound_shipment_id UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    deadhead_km          NUMERIC(8, 2) NOT NULL DEFAULT 0,
    saved_empty_km       NUMERIC(8, 2) NOT NULL DEFAULT 0,
    status               TEXT        NOT NULL DEFAULT 'ACCEPTED'
                         CHECK (status IN ('ACCEPTED', 'COMPLETED', 'DISMISSED')),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, inbound_shipment_id, outbound_shipment_id)
);

DROP TRIGGER IF EXISTS backhaul_matches_immutable_org_id ON public.backhaul_matches;
CREATE TRIGGER backhaul_matches_immutable_org_id
    BEFORE UPDATE ON public.backhaul_matches
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.backhaul_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backhaul_matches FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.backhaul_matches;
CREATE POLICY tenant_isolation ON public.backhaul_matches
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

-- 6. Lock down PostgREST exposed roles & grant DML to logistics_app
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE
            public.shipment_cutoffs,
            public.carrier_fraud_events,
            public.warehouse_bins,
            public.pick_waves,
            public.backhaul_matches
        FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
            public.shipment_cutoffs,
            public.carrier_fraud_events,
            public.warehouse_bins,
            public.pick_waves,
            public.backhaul_matches
        TO logistics_app;
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('033_execution_discipline_guardrails')
    ON CONFLICT (version) DO NOTHING;
