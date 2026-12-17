-- 031_dispatch_tasks_and_notifications.sql
-- Internal team dispatch notification inbox, warehouse pick-pack-dispatch
-- handover tasks, and optional per-workspace Slack Ops Incoming Webhook config.

-- 1. Optional per-workspace Slack Ops Webhook (sealed at rest)
ALTER TABLE public.organisations
    ADD COLUMN IF NOT EXISTS ops_slack_webhook_url_sealed TEXT,
    ADD COLUMN IF NOT EXISTS ops_slack_channel_label TEXT;

-- 2. Warehouse floor fulfillment / dispatch handover tasks
CREATE TABLE IF NOT EXISTS public.dispatch_tasks (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                        DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    shipment_id         UUID        NOT NULL REFERENCES public.shipments(id) ON DELETE CASCADE,
    shipment_ref        TEXT        NOT NULL,
    order_ref           TEXT,
    warehouse_code      TEXT,
    status              TEXT        NOT NULL DEFAULT 'READY_TO_PICK'
                        CHECK (status IN (
                            'READY_TO_PICK',
                            'PICKING',
                            'PACKED',
                            'DISPATCHED',
                            'SHORT_STOCK',
                            'CANCELLED'
                        )),
    assigned_to_user_id UUID        REFERENCES public.users(id) ON DELETE SET NULL,
    assigned_to_name    TEXT,
    package_count       INTEGER     CHECK (package_count IS NULL OR package_count > 0),
    declared_weight_kg  NUMERIC(12, 3),
    actual_weight_kg    NUMERIC(12, 3) CHECK (actual_weight_kg IS NULL OR actual_weight_kg > 0),
    seal_number         TEXT,
    tracking_ref        TEXT,
    handover_notes      TEXT,
    dispatch_due_at     TIMESTAMPTZ,
    picked_at           TIMESTAMPTZ,
    packed_at           TIMESTAMPTZ,
    dispatched_at       TIMESTAMPTZ,
    metadata            JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (org_id, shipment_id)
);

CREATE INDEX IF NOT EXISTS dispatch_tasks_org_status_due_idx
    ON public.dispatch_tasks (org_id, status, dispatch_due_at ASC NULLS LAST);

CREATE INDEX IF NOT EXISTS dispatch_tasks_org_updated_idx
    ON public.dispatch_tasks (org_id, updated_at DESC);

DROP TRIGGER IF EXISTS dispatch_tasks_updated_at ON public.dispatch_tasks;
CREATE TRIGGER dispatch_tasks_updated_at
    BEFORE UPDATE ON public.dispatch_tasks
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS dispatch_tasks_immutable_org_id ON public.dispatch_tasks;
CREATE TRIGGER dispatch_tasks_immutable_org_id
    BEFORE UPDATE ON public.dispatch_tasks
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.dispatch_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispatch_tasks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.dispatch_tasks;
CREATE POLICY tenant_isolation ON public.dispatch_tasks
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

-- 3. Internal Team Notifications (in-app bell + email/Slack audit log)
CREATE TABLE IF NOT EXISTS public.team_notifications (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id            UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                      DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    user_id           UUID        REFERENCES public.users(id) ON DELETE CASCADE,
    kind              TEXT        NOT NULL
                      CHECK (kind IN (
                          'DISPATCH_READY',
                          'DISPATCH_OVERDUE',
                          'APPROVAL_REQUIRED',
                          'EXCEPTION_RAISED',
                          'ORDER_DISPATCHED',
                          'ORDER_DELIVERED'
                      )),
    severity          TEXT        NOT NULL DEFAULT 'INFO'
                      CHECK (severity IN ('INFO', 'WARN', 'HIGH', 'CRITICAL')),
    target_roles      TEXT[]      NOT NULL DEFAULT ARRAY['ADMIN', 'DISPATCHER']::TEXT[],
    target_department TEXT,
    shipment_id       UUID        REFERENCES public.shipments(id) ON DELETE SET NULL,
    shipment_ref      TEXT,
    order_ref         TEXT,
    title             TEXT        NOT NULL,
    body              TEXT        NOT NULL,
    action_url        TEXT,
    dedupe_key        TEXT,
    read_by           UUID[]      NOT NULL DEFAULT ARRAY[]::UUID[],
    metadata          JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS team_notifications_org_created_idx
    ON public.team_notifications (org_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS team_notifications_org_dedupe_idx
    ON public.team_notifications (org_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL;

DROP TRIGGER IF EXISTS team_notifications_immutable_org_id ON public.team_notifications;
CREATE TRIGGER team_notifications_immutable_org_id
    BEFORE UPDATE ON public.team_notifications
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

ALTER TABLE public.team_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.team_notifications;
CREATE POLICY tenant_isolation ON public.team_notifications
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

-- 4. Lock down PostgREST exposed roles & grant DML to logistics_app
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE public.dispatch_tasks, public.team_notifications FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE
            ON TABLE public.dispatch_tasks, public.team_notifications
            TO logistics_app;
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('031_dispatch_tasks_and_notifications')
    ON CONFLICT (version) DO NOTHING;
