-- 030_agent_shared_memory.sql
-- Persistent, multi-tenant shared execution state, decisions, tool results,
-- conversation summaries, and execution artifacts for Control Tower AI agents.

CREATE TABLE IF NOT EXISTS public.agent_memory_entries (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID        NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE
                 DEFAULT nullif(current_setting('app.current_org', true), '')::uuid,
    thread_id    TEXT,
    shipment_id  UUID        REFERENCES public.shipments(id) ON DELETE CASCADE,
    shipment_ref TEXT,
    order_ref    TEXT,
    agent_id     TEXT        NOT NULL,
    scope        TEXT        NOT NULL
                 CHECK (scope IN (
                     'EXECUTION_STATE',
                     'DECISION',
                     'TOOL_RESULT',
                     'ARTIFACT',
                     'CONVERSATION',
                     'TASK_HISTORY'
                 )),
    domain       TEXT        NOT NULL DEFAULT 'orchestration',
    importance   SMALLINT    NOT NULL DEFAULT 5 CHECK (importance BETWEEN 1 AND 10),
    summary      TEXT        NOT NULL,
    payload      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    expires_at   TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_memory_org_created_idx
    ON public.agent_memory_entries (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS agent_memory_org_shipment_idx
    ON public.agent_memory_entries (org_id, shipment_id, created_at DESC)
    WHERE shipment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_memory_org_thread_idx
    ON public.agent_memory_entries (org_id, thread_id, created_at ASC)
    WHERE thread_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_memory_org_domain_idx
    ON public.agent_memory_entries (org_id, domain, importance DESC, created_at DESC);

ALTER TABLE public.agent_memory_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_memory_entries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.agent_memory_entries;
CREATE POLICY tenant_isolation ON public.agent_memory_entries
    USING (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    )
    WITH CHECK (
        org_id = (SELECT public.app_current_org_id())
        OR (SELECT current_setting('app.system', true)) = 'on'
    );

DROP TRIGGER IF EXISTS agent_memory_entries_immutable_org_id ON public.agent_memory_entries;
CREATE TRIGGER agent_memory_entries_immutable_org_id
    BEFORE UPDATE ON public.agent_memory_entries
    FOR EACH ROW EXECUTE FUNCTION public.prevent_org_id_reassignment();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON TABLE public.agent_memory_entries FROM anon, authenticated;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.agent_memory_entries TO logistics_app;
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('030_agent_shared_memory')
    ON CONFLICT (version) DO NOTHING;
