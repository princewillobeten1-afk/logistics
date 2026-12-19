-- 037_sector_workflows_phase_b.sql
-- Phase B US 9-Sector Workflows:
--   1. load_tenders (Brokerage & 3PL Waterfall / Broadcast Tendering & Rate Confirmations)
--   2. drayage_containers (Intermodal & Port Drayage Container, Chassis Pool & Last Free Day)
--   3. inbound_asns (E-Commerce 3PL Inbound Receiving / WRO / EDI 943 & OS&D Quarantine)
--   4. return_authorizations (RMA Returns Portal & Restock/Quarantine Triage)
--   5. delivery_routes & delivery_route_stops (Regional Parcel & Last-Mile Multi-Stop Sequencing)

-- 1. Load Tenders (Segment 2: Freight Brokerage & 3PL)
CREATE TABLE IF NOT EXISTS public.load_tenders (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id               UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                         DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id          UUID        REFERENCES public.shipments(id) ON DELETE CASCADE,
    shipment_ref         TEXT        NOT NULL,
    carrier_id           UUID        REFERENCES public.carriers(id) ON DELETE SET NULL,
    carrier_code         TEXT        NOT NULL,
    carrier_name         TEXT        NOT NULL,
    tender_mode          TEXT        NOT NULL DEFAULT 'WATERFALL'
                         CHECK (tender_mode IN ('WATERFALL', 'BROADCAST', 'SPOT')),
    rank_order           INTEGER     NOT NULL DEFAULT 1,
    offered_amount_minor BIGINT      NOT NULL DEFAULT 0,
    currency             CHAR(3)     NOT NULL DEFAULT 'USD',
    status               TEXT        NOT NULL DEFAULT 'OFFERED'
                         CHECK (status IN ('QUEUED', 'OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
    rate_con_number      TEXT,
    expires_at           TIMESTAMPTZ,
    responded_at         TIMESTAMPTZ,
    notes                TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS load_tenders_org_ship_idx
    ON public.load_tenders (org_id, shipment_ref, rank_order);

-- 2. Drayage Containers & Chassis Pool (Segment 5: Intermodal & Port Drayage)
CREATE TABLE IF NOT EXISTS public.drayage_containers (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                          DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id           UUID        REFERENCES public.shipments(id) ON DELETE SET NULL,
    shipment_ref          TEXT,
    container_number      TEXT        NOT NULL,
    container_size        TEXT        NOT NULL DEFAULT '40HC'
                          CHECK (container_size IN ('20FT', '40FT', '40HC', '45FT', '53FT')),
    chassis_number        TEXT,
    chassis_pool          TEXT        NOT NULL DEFAULT 'TRAC'
                          CHECK (chassis_pool IN ('TRAC', 'DCLI', 'FLEXIVAN', 'DIRECT', 'OWNED', 'OTHER')),
    port_terminal         TEXT        NOT NULL,
    steamship_line        TEXT,
    last_free_day_at      TIMESTAMPTZ NOT NULL,
    empty_return_depot    TEXT,
    transload_status      TEXT        NOT NULL DEFAULT 'NONE'
                          CHECK (transload_status IN ('NONE', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED')),
    status                TEXT        NOT NULL DEFAULT 'AT_PORT'
                          CHECK (status IN ('AT_PORT', 'DISPATCHED', 'OUTGATED', 'AT_WAREHOUSE', 'EMPTY_RETURNED')),
    demurrage_daily_minor BIGINT      NOT NULL DEFAULT 15000,
    currency              CHAR(3)     NOT NULL DEFAULT 'USD',
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS drayage_containers_org_lfd_idx
    ON public.drayage_containers (org_id, last_free_day_at ASC);

-- 3. Inbound ASNs / WROs (Segment 7: E-Commerce Fulfillment 3PL)
CREATE TABLE IF NOT EXISTS public.inbound_asns (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                        DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    asn_number          TEXT        NOT NULL,
    warehouse_id        UUID        REFERENCES public.warehouses(id) ON DELETE SET NULL,
    warehouse_code      TEXT,
    customer_name       TEXT,
    supplier_name       TEXT        NOT NULL,
    expected_arrival_at TIMESTAMPTZ,
    received_at         TIMESTAMPTZ,
    status              TEXT        NOT NULL DEFAULT 'SCHEDULED'
                        CHECK (status IN ('SCHEDULED', 'ARRIVED', 'RECEIVING', 'RECEIVED', 'OSD_QUARANTINE')),
    lines               JSONB       NOT NULL DEFAULT '[]'::jsonb,
    osd_notes           TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, asn_number)
);

CREATE INDEX IF NOT EXISTS inbound_asns_org_status_idx
    ON public.inbound_asns (org_id, status, created_at DESC);

-- 4. Return Authorizations / RMA (Segment 7: E-Commerce & Reverse Logistics)
-- Reuse existing public.return_authorizations table (uses `state` & `refund_minor`);
-- ensure index on (org_id, state, created_at DESC) exists.
CREATE INDEX IF NOT EXISTS return_authorizations_org_state_idx
    ON public.return_authorizations (org_id, state, created_at DESC);

-- 5. Multi-Stop Last-Mile Delivery Routes & Stops (Segment 8: Regional Parcel & Last-Mile)
CREATE TABLE IF NOT EXISTS public.delivery_routes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                    DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    route_code      TEXT        NOT NULL,
    driver_name     TEXT        NOT NULL,
    driver_phone    TEXT,
    vehicle_label   TEXT,
    route_token     TEXT        NOT NULL UNIQUE,
    status          TEXT        NOT NULL DEFAULT 'PLANNED'
                    CHECK (status IN ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    planned_date    DATE        NOT NULL DEFAULT CURRENT_DATE,
    total_stops     INTEGER     NOT NULL DEFAULT 0,
    completed_stops INTEGER     NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, route_code)
);

CREATE TABLE IF NOT EXISTS public.delivery_route_stops (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                     DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    route_id         UUID        NOT NULL REFERENCES public.delivery_routes(id) ON DELETE CASCADE,
    shipment_id      UUID        REFERENCES public.shipments(id) ON DELETE SET NULL,
    shipment_ref     TEXT        NOT NULL,
    stop_sequence    INTEGER     NOT NULL,
    recipient_name   TEXT        NOT NULL,
    recipient_phone  TEXT,
    address          TEXT        NOT NULL,
    city             TEXT,
    window_start     TIMESTAMPTZ,
    window_end       TIMESTAMPTZ,
    cod_amount_minor BIGINT      NOT NULL DEFAULT 0,
    currency         CHAR(3)     NOT NULL DEFAULT 'USD',
    status           TEXT        NOT NULL DEFAULT 'PENDING'
                     CHECK (status IN ('PENDING', 'EN_ROUTE', 'DELIVERED', 'FAILED', 'RESCHEDULED')),
    pod_notes        TEXT,
    completed_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS delivery_route_stops_route_seq_idx
    ON public.delivery_route_stops (org_id, route_id, stop_sequence ASC);

-- Standard triggers, RLS policies, and logistics_app grants across all 6 new tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'load_tenders',
        'drayage_containers',
        'inbound_asns',
        'return_authorizations',
        'delivery_routes',
        'delivery_route_stops'
    ] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I_updated_at ON public.%I', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER %I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
            tbl, tbl
        );
        EXECUTE format('DROP TRIGGER IF EXISTS %I_immutable_org_id ON public.%I', tbl, tbl);
        EXECUTE format(
            'CREATE TRIGGER %I_immutable_org_id BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment()',
            tbl, tbl
        );
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON public.%I USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting(''app.system'', true)) = ''on'') WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting(''app.system'', true)) = ''on'')',
            tbl
        );
    END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.load_tenders,
    public.drayage_containers,
    public.inbound_asns,
    public.return_authorizations,
    public.delivery_routes,
    public.delivery_route_stops
TO logistics_app;
