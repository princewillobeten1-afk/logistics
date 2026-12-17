-- 032_phase1_commercial_execution.sql
-- Phase 1 Commercial & Physical Execution tables and columns:
--   1. invoice_lines + extended invoice fields (FAP audit variance, partial payments, notes)
--   2. shipment COD & delivery OTP + public tracking toggle
--   3. driver_trip_tokens (zero-login tokenized driver mobile ePOD links)
--   4. delivery_attempts (POD photos, signatures, OTP verification, NDR tracking)
--   5. claim_notes/evidence_document_ids + tenant-safe indexes

-- 1. Extend invoices for FAP 3-way match, partial payments, and metadata
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS amount_paid_minor BIGINT      NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS expected_minor    BIGINT,
    ADD COLUMN IF NOT EXISTS variance_minor    BIGINT,
    ADD COLUMN IF NOT EXISTS payment_method    TEXT,
    ADD COLUMN IF NOT EXISTS payment_reference TEXT,
    ADD COLUMN IF NOT EXISTS notes             TEXT,
    ADD COLUMN IF NOT EXISTS updated_at        TIMESTAMPTZ NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS invoices_updated_at ON public.invoices;
CREATE TRIGGER invoices_updated_at
    BEFORE UPDATE ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS invoices_org_created_idx
    ON public.invoices (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS invoices_org_direction_state_idx
    ON public.invoices (org_id, direction, state);

-- 2. invoice_lines
CREATE TABLE IF NOT EXISTS public.invoice_lines (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                 DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    invoice_id   UUID        NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    description  TEXT        NOT NULL,
    category     TEXT        NOT NULL DEFAULT 'FREIGHT'
                 CHECK (category IN (
                     'FREIGHT', 'FUEL', 'HANDLING', 'CUSTOMS',
                     'INSURANCE', 'ACCESSORIAL', 'TAX', 'DISCOUNT'
                 )),
    quantity     NUMERIC(12, 3) NOT NULL DEFAULT 1,
    unit_minor   BIGINT      NOT NULL DEFAULT 0,
    total_minor  BIGINT      NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoice_lines_invoice_idx
    ON public.invoice_lines (invoice_id);
CREATE INDEX IF NOT EXISTS invoice_lines_org_idx
    ON public.invoice_lines (org_id);

DROP TRIGGER IF EXISTS invoice_lines_immutable_org_id ON public.invoice_lines;
CREATE TRIGGER invoice_lines_immutable_org_id
    BEFORE UPDATE ON public.invoice_lines
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_lines FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.invoice_lines;
CREATE POLICY tenant_isolation ON public.invoice_lines
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

-- 3. Extend shipments for Cash-on-Delivery (COD), Delivery OTP, and Public Tracking
ALTER TABLE public.shipments
    ADD COLUMN IF NOT EXISTS cod_amount_minor       BIGINT  NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cod_currency           CHAR(3) REFERENCES public.currencies(code),
    ADD COLUMN IF NOT EXISTS cod_status             TEXT    NOT NULL DEFAULT 'NONE'
        CHECK (cod_status IN ('NONE', 'PENDING', 'COLLECTED_BY_DRIVER', 'REMITTED', 'CANCELLED')),
    ADD COLUMN IF NOT EXISTS cod_collected_at       TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cod_remitted_at        TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS delivery_otp_hash      TEXT,
    ADD COLUMN IF NOT EXISTS delivery_otp_required  BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS public_tracking_enabled BOOLEAN NOT NULL DEFAULT true;

-- 4. driver_trip_tokens (zero-login signed/hashed links for drivers)
CREATE TABLE IF NOT EXISTS public.driver_trip_tokens (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id            UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                      DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id       UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    dispatch_task_id  UUID        REFERENCES public.dispatch_tasks(id) ON DELETE SET NULL,
    driver_name       TEXT,
    driver_phone      TEXT,
    vehicle_label     TEXT,
    token_hash        TEXT        NOT NULL UNIQUE,
    expires_at        TIMESTAMPTZ NOT NULL,
    revoked_at        TIMESTAMPTZ,
    last_accessed_at  TIMESTAMPTZ,
    created_by        UUID        REFERENCES public.users(id) ON DELETE SET NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS driver_trip_tokens_org_shipment_idx
    ON public.driver_trip_tokens (org_id, shipment_id, created_at DESC);

DROP TRIGGER IF EXISTS driver_trip_tokens_immutable_org_id ON public.driver_trip_tokens;
CREATE TRIGGER driver_trip_tokens_immutable_org_id
    BEFORE UPDATE ON public.driver_trip_tokens
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.driver_trip_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_trip_tokens FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.driver_trip_tokens;
CREATE POLICY tenant_isolation ON public.driver_trip_tokens
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

-- 5. delivery_attempts (ePOD photos, digital signatures, OTP, NDR, COD)
CREATE TABLE IF NOT EXISTS public.delivery_attempts (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                          DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id           UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    driver_token_id       UUID        REFERENCES public.driver_trip_tokens(id) ON DELETE SET NULL,
    attempt_number        INTEGER     NOT NULL DEFAULT 1,
    outcome               TEXT        NOT NULL
                          CHECK (outcome IN ('DELIVERED', 'FAILED', 'PARTIAL')),
    ndr_reason            TEXT,
    recipient_name        TEXT,
    photo_document_id     UUID        REFERENCES public.documents(id) ON DELETE SET NULL,
    signature_document_id UUID        REFERENCES public.documents(id) ON DELETE SET NULL,
    otp_verified          BOOLEAN     NOT NULL DEFAULT false,
    cod_collected_minor   BIGINT      NOT NULL DEFAULT 0,
    latitude              NUMERIC(9, 6),
    longitude             NUMERIC(9, 6),
    notes                 TEXT,
    recorded_by           TEXT,
    recorded_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS delivery_attempts_org_shipment_idx
    ON public.delivery_attempts (org_id, shipment_id, recorded_at DESC);

DROP TRIGGER IF EXISTS delivery_attempts_immutable_org_id ON public.delivery_attempts;
CREATE TRIGGER delivery_attempts_immutable_org_id
    BEFORE UPDATE ON public.delivery_attempts
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.delivery_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_attempts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.delivery_attempts;
CREATE POLICY tenant_isolation ON public.delivery_attempts
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

-- 6. Extend claims with resolution notes & supporting document IDs + tenant indexes
ALTER TABLE public.claims
    ADD COLUMN IF NOT EXISTS resolution_notes TEXT,
    ADD COLUMN IF NOT EXISTS evidence_document_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS claims_updated_at ON public.claims;
CREATE TRIGGER claims_updated_at
    BEFORE UPDATE ON public.claims
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS claims_org_created_idx
    ON public.claims (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS claims_org_state_idx
    ON public.claims (org_id, state);

CREATE INDEX IF NOT EXISTS products_org_sku_idx
    ON public.products (org_id, sku);
CREATE INDEX IF NOT EXISTS carrier_rates_org_carrier_idx
    ON public.carrier_rates (org_id, carrier_id, mode);

-- 7. Lock down PostgREST exposed roles & grant DML to logistics_app
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE
            public.invoice_lines,
            public.driver_trip_tokens,
            public.delivery_attempts
        FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
            public.invoice_lines,
            public.driver_trip_tokens,
            public.delivery_attempts
        TO logistics_app;
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('032_phase1_commercial_execution')
    ON CONFLICT (version) DO NOTHING;
