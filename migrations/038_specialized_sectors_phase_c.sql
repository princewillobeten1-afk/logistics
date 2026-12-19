-- 038_specialized_sectors_phase_c.sql
-- Phase C Specialized & Regulated US Logistics Sectors:
--   1. LTL PRO #, Global Forwarding MBL/HBL & Section 321 columns on shipments
--   2. FTL / Tank / Flatbed equipment type, HOS & PM columns on conveyances
--   3. cold_storage_lots & temperature_readings (Segment 6: Cold Chain WMS + IoT Telemetry)
--   4. cross_dock_manifests (Segment 3: LTL Hub-and-Spoke Cross-Dock)
--   5. fleet_maintenance_logs (Segment 4: FTL Daily DVIR & PM Service A/B/C/D)

-- 1. Shipments extensions (LTL PRO # & Global Forwarding MBL/HBL/Section 321)
ALTER TABLE public.shipments
    ADD COLUMN IF NOT EXISTS pro_number           TEXT,
    ADD COLUMN IF NOT EXISTS master_bol_number    TEXT,
    ADD COLUMN IF NOT EXISTS house_bol_number     TEXT,
    ADD COLUMN IF NOT EXISTS section_321_eligible BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS declared_value_minor BIGINT;

CREATE INDEX IF NOT EXISTS shipments_org_pro_idx
    ON public.shipments (org_id, pro_number) WHERE pro_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS shipments_org_mbl_idx
    ON public.shipments (org_id, master_bol_number) WHERE master_bol_number IS NOT NULL;

-- 2. Conveyances extensions (FTL / Tank / Flatbed / HOS / PM)
ALTER TABLE public.conveyances
    ADD COLUMN IF NOT EXISTS equipment_type             TEXT NOT NULL DEFAULT 'DRY_VAN',
    ADD COLUMN IF NOT EXISTS next_pm_due_at             TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS pm_tier                    TEXT DEFAULT 'PM_A',
    ADD COLUMN IF NOT EXISTS hos_drive_remaining_hours  NUMERIC(4,2) DEFAULT 11.00,
    ADD COLUMN IF NOT EXISTS hos_window_remaining_hours NUMERIC(4,2) DEFAULT 14.00,
    ADD COLUMN IF NOT EXISTS tank_wash_certified_at     TIMESTAMPTZ;

-- 3. Cold Storage Lots (Segment 6: FEFO + Temperature Zone + Pallet-Day Billing)
CREATE TABLE IF NOT EXISTS public.cold_storage_lots (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id                UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                          DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    lpn_code              TEXT        NOT NULL,
    warehouse_id          UUID        REFERENCES public.warehouses(id) ON DELETE SET NULL,
    warehouse_code        TEXT,
    sku                   TEXT        NOT NULL,
    lot_number            TEXT        NOT NULL,
    temp_zone             TEXT        NOT NULL DEFAULT 'CHILLED'
                          CHECK (temp_zone IN ('FROZEN', 'CHILLED', 'AMBIENT')),
    min_temp_c            NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    max_temp_c            NUMERIC(5,2) NOT NULL DEFAULT 4.00,
    pallet_count          INTEGER     NOT NULL DEFAULT 1,
    pallet_day_rate_minor BIGINT      NOT NULL DEFAULT 350,
    currency              CHAR(3)     NOT NULL DEFAULT 'USD',
    admitted_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at            TIMESTAMPTZ,
    status                TEXT        NOT NULL DEFAULT 'ACTIVE'
                          CHECK (status IN ('ACTIVE', 'QUARANTINE', 'EXPIRED', 'RELEASED')),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, lpn_code)
);

CREATE INDEX IF NOT EXISTS cold_storage_lots_org_fefo_idx
    ON public.cold_storage_lots (org_id, temp_zone, expires_at ASC);

-- 4. IoT Temperature & Humidity Readings (Segment 6: Excursion Monitoring)
CREATE TABLE IF NOT EXISTS public.temperature_readings (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                   DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    sensor_id      TEXT        NOT NULL,
    warehouse_code TEXT,
    shipment_ref   TEXT,
    temp_zone      TEXT        NOT NULL DEFAULT 'CHILLED'
                   CHECK (temp_zone IN ('FROZEN', 'CHILLED', 'AMBIENT')),
    temperature_c  NUMERIC(5,2) NOT NULL,
    humidity_pct   NUMERIC(5,2),
    excursion      BOOLEAN     NOT NULL DEFAULT false,
    threshold_note TEXT,
    recorded_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS temperature_readings_org_recorded_idx
    ON public.temperature_readings (org_id, recorded_at DESC);

-- 5. LTL Cross-Dock Manifests (Segment 3: Hub-and-Spoke LTL Terminal Consolidation)
CREATE TABLE IF NOT EXISTS public.cross_dock_manifests (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id           UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                     DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    manifest_number  TEXT        NOT NULL,
    terminal_code    TEXT        NOT NULL,
    inbound_trailer  TEXT        NOT NULL,
    outbound_trailer TEXT,
    dock_door        TEXT,
    pro_numbers      JSONB       NOT NULL DEFAULT '[]'::jsonb,
    total_pallets    INTEGER     NOT NULL DEFAULT 0,
    total_weight_kg  NUMERIC(10,2) NOT NULL DEFAULT 0,
    status           TEXT        NOT NULL DEFAULT 'STAGED'
                     CHECK (status IN ('STAGED', 'STRIPPING', 'CROSS_DOCKING', 'LOADED', 'DISPATCHED')),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, manifest_number)
);

-- 6. Fleet Maintenance & Daily DVIR Logs (Segment 4: 49 CFR Part 396 Compliance)
CREATE TABLE IF NOT EXISTS public.fleet_maintenance_logs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                    DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    conveyance_id   UUID        REFERENCES public.conveyances(id) ON DELETE CASCADE,
    unit_label      TEXT        NOT NULL,
    log_type        TEXT        NOT NULL
                    CHECK (log_type IN ('DAILY_DVIR', 'PM_A', 'PM_B', 'PM_C', 'PM_D', 'ANNUAL_DOT', 'TANK_WASH')),
    odometer_miles  INTEGER,
    defects_found   BOOLEAN     NOT NULL DEFAULT false,
    defect_notes    TEXT,
    out_of_service  BOOLEAN     NOT NULL DEFAULT false,
    certified_by    TEXT,
    performed_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fleet_maintenance_logs_org_unit_idx
    ON public.fleet_maintenance_logs (org_id, unit_label, performed_at DESC);

-- Triggers, RLS, and logistics_app grants across all 4 new tables
DO $$
DECLARE
    tbl TEXT;
BEGIN
    FOREACH tbl IN ARRAY ARRAY[
        'cold_storage_lots',
        'temperature_readings',
        'cross_dock_manifests',
        'fleet_maintenance_logs'
    ] LOOP
        IF tbl IN ('cold_storage_lots', 'cross_dock_manifests') THEN
            EXECUTE format('DROP TRIGGER IF EXISTS %I_updated_at ON public.%I', tbl, tbl);
            EXECUTE format(
                'CREATE TRIGGER %I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at()',
                tbl, tbl
            );
        END IF;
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
    public.cold_storage_lots,
    public.temperature_readings,
    public.cross_dock_manifests,
    public.fleet_maintenance_logs
TO logistics_app;
