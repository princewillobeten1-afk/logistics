-- 028_supabase_postgrest_hardening.sql
-- Hardens Supabase PostgREST exposure while keeping Control Tower's
-- `SET LOCAL ROLE logistics_app` + `app.current_org` RLS architecture intact.
-- Safe to run on both Supabase Postgres and plain local PostgreSQL.

CREATE OR REPLACE FUNCTION public.app_current_org_id()
RETURNS UUID
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT nullif(current_setting('app.current_org', true), '')::uuid;
$$;

ALTER FUNCTION public.set_updated_at() SET search_path = public, pg_temp;
ALTER FUNCTION public.ensure_tracking_partitions(integer) SET search_path = public, pg_temp;

-- Revoke direct PostgREST access when Supabase's anon/authenticated roles exist
DO $$
DECLARE
    r RECORD;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        FOR r IN
            SELECT tablename FROM pg_tables
            WHERE schemaname = 'public' AND tablename <> 'Logistics'
        LOOP
            EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', r.tablename);
        END LOOP;

        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
        REVOKE EXECUTE ON FUNCTION public.ensure_tracking_partition(date) FROM PUBLIC, anon, authenticated;
        REVOKE EXECUTE ON FUNCTION public.ensure_tracking_partitions(integer) FROM PUBLIC, anon, authenticated;
    END IF;
END $$;

-- Ensure logistics_app holds DML and helper function grants
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'logistics_app') THEN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
            GRANT logistics_app TO postgres;
        END IF;
        GRANT USAGE ON SCHEMA public TO logistics_app;
        GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public TO logistics_app;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO logistics_app;
        GRANT EXECUTE ON FUNCTION public.app_current_org_id() TO logistics_app;
        GRANT EXECUTE ON FUNCTION public.ensure_tracking_partition(date) TO logistics_app;
        GRANT EXECUTE ON FUNCTION public.ensure_tracking_partitions(integer) TO logistics_app;

        -- Policies for global reference & identity tables (without FORCE RLS so connection owner identityQuery works)
        DROP POLICY IF EXISTS logistics_app_read_currencies ON public.currencies;
        CREATE POLICY logistics_app_read_currencies ON public.currencies
            FOR SELECT TO logistics_app USING (true);

        DROP POLICY IF EXISTS logistics_app_read_fx_rates ON public.fx_rates;
        CREATE POLICY logistics_app_read_fx_rates ON public.fx_rates
            FOR SELECT TO logistics_app USING (true);

        DROP POLICY IF EXISTS logistics_app_system_fx_rates ON public.fx_rates;
        CREATE POLICY logistics_app_system_fx_rates ON public.fx_rates
            FOR ALL TO logistics_app
            USING (current_setting('app.system', true) = 'on')
            WITH CHECK (current_setting('app.system', true) = 'on');

        DROP POLICY IF EXISTS logistics_app_read_migrations ON public.schema_migrations;
        CREATE POLICY logistics_app_read_migrations ON public.schema_migrations
            FOR SELECT TO logistics_app USING (true);

        DROP POLICY IF EXISTS logistics_app_own_org ON public.organisations;
        CREATE POLICY logistics_app_own_org ON public.organisations
            FOR SELECT TO logistics_app
            USING (id = public.app_current_org_id() OR current_setting('app.system', true) = 'on');

        DROP POLICY IF EXISTS logistics_app_update_own_org ON public.organisations;
        CREATE POLICY logistics_app_update_own_org ON public.organisations
            FOR UPDATE TO logistics_app
            USING (id = public.app_current_org_id() OR current_setting('app.system', true) = 'on')
            WITH CHECK (id = public.app_current_org_id() OR current_setting('app.system', true) = 'on');

        DROP POLICY IF EXISTS logistics_app_org_users ON public.users;
        CREATE POLICY logistics_app_org_users ON public.users
            FOR ALL TO logistics_app
            USING (org_id = public.app_current_org_id() OR current_setting('app.system', true) = 'on')
            WITH CHECK (org_id = public.app_current_org_id() OR current_setting('app.system', true) = 'on');

        DROP POLICY IF EXISTS logistics_app_system_sessions ON public.sessions;
        CREATE POLICY logistics_app_system_sessions ON public.sessions
            FOR ALL TO logistics_app
            USING (current_setting('app.system', true) = 'on')
            WITH CHECK (current_setting('app.system', true) = 'on');

        DROP POLICY IF EXISTS logistics_app_system_password_resets ON public.password_resets;
        CREATE POLICY logistics_app_system_password_resets ON public.password_resets
            FOR ALL TO logistics_app
            USING (current_setting('app.system', true) = 'on')
            WITH CHECK (current_setting('app.system', true) = 'on');
    END IF;
END $$;

-- Ensure child partitions of tracking_events also have tenant_isolation
DO $$
DECLARE
    part RECORD;
BEGIN
    FOR part IN
        SELECT c.relname
        FROM pg_inherits i
        JOIN pg_class p ON p.oid = i.inhparent
        JOIN pg_class c ON c.oid = i.inhrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND p.relname = 'tracking_events'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', part.relname);
        EXECUTE format(
            'CREATE POLICY tenant_isolation ON public.%I USING (org_id = public.app_current_org_id() OR current_setting(''app.system'', true) = ''on'') WITH CHECK (org_id = public.app_current_org_id() OR current_setting(''app.system'', true) = ''on'')',
            part.relname
        );
    END LOOP;
END $$;

INSERT INTO public.schema_migrations (version) VALUES ('028_supabase_postgrest_hardening')
    ON CONFLICT (version) DO NOTHING;
