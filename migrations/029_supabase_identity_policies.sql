-- 029_supabase_identity_policies.sql
-- Allows pre-auth identityQuery (running as logistics_app with empty app.current_org)
-- to read/write identity tables when RLS is auto-enabled (e.g. Supabase), while
-- keeping anon/authenticated blocked and all tenant business tables strictly
-- isolated under FORCE ROW LEVEL SECURITY.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        DROP POLICY IF EXISTS logistics_app_own_org ON public.organisations;
        DROP POLICY IF EXISTS logistics_app_update_own_org ON public.organisations;
        DROP POLICY IF EXISTS logistics_app_identity_organisations ON public.organisations;
        CREATE POLICY logistics_app_identity_organisations ON public.organisations
            FOR ALL TO logistics_app
            USING (current_user = 'logistics_app')
            WITH CHECK (current_user = 'logistics_app');

        DROP POLICY IF EXISTS logistics_app_org_users ON public.users;
        DROP POLICY IF EXISTS logistics_app_identity_users ON public.users;
        CREATE POLICY logistics_app_identity_users ON public.users
            FOR ALL TO logistics_app
            USING (current_user = 'logistics_app')
            WITH CHECK (current_user = 'logistics_app');

        DROP POLICY IF EXISTS logistics_app_system_sessions ON public.sessions;
        DROP POLICY IF EXISTS logistics_app_identity_sessions ON public.sessions;
        CREATE POLICY logistics_app_identity_sessions ON public.sessions
            FOR ALL TO logistics_app
            USING (current_user = 'logistics_app')
            WITH CHECK (current_user = 'logistics_app');

        DROP POLICY IF EXISTS logistics_app_system_password_resets ON public.password_resets;
        DROP POLICY IF EXISTS logistics_app_identity_password_resets ON public.password_resets;
        CREATE POLICY logistics_app_identity_password_resets ON public.password_resets
            FOR ALL TO logistics_app
            USING (current_user = 'logistics_app')
            WITH CHECK (current_user = 'logistics_app');
    END IF;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('029_supabase_identity_policies')
    ON CONFLICT (version) DO NOTHING;
