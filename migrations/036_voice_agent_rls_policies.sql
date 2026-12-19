-- 036_voice_agent_rls_policies.sql
-- Add tenant_isolation RLS policies for Supply Chain Voice Agent tables
-- (voice_calls, voice_automation_rules, twilio_voice_configs) and system policy
-- for worker_heartbeats so logistics_app can read/write rows under RLS.

ALTER TABLE public.voice_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_calls FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.voice_calls;
CREATE POLICY tenant_isolation ON public.voice_calls
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

ALTER TABLE public.voice_automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_automation_rules FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.voice_automation_rules;
CREATE POLICY tenant_isolation ON public.voice_automation_rules
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

ALTER TABLE public.twilio_voice_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.twilio_voice_configs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.twilio_voice_configs;
CREATE POLICY tenant_isolation ON public.twilio_voice_configs
    USING (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK (org_id = (SELECT public.app_current_org_id()) OR (SELECT current_setting('app.system', true)) = 'on');

GRANT SELECT, INSERT, UPDATE, DELETE ON
    public.voice_calls,
    public.voice_automation_rules,
    public.twilio_voice_configs
TO logistics_app;

-- Platform-level worker_heartbeats policy (accessed via querySystem / app.system = 'on')
DROP POLICY IF EXISTS system_access ON public.worker_heartbeats;
CREATE POLICY system_access ON public.worker_heartbeats
    USING ((SELECT current_setting('app.system', true)) = 'on')
    WITH CHECK ((SELECT current_setting('app.system', true)) = 'on');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.worker_heartbeats TO logistics_app;
