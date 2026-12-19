-- Move every database cron and function call from https://nextquark-dashboard.vercel.app
-- (deployment disabled, 402 DEPLOYMENT_DISABLED) to https://nextquark-dashboard-neon.vercel.app, 2026-12-19.
-- Already applied to production on that date: pg_cron jobs dispatch-applications, admin-notify,
-- process-job-sync and user-platforms, plus function public.trigger_profile_created_webhook.
-- Undo: swap the two URLs in new_host / old_host and run again.
DO $$
DECLARE
  new_host text := 'https://nextquark-dashboard-neon.vercel.app';
  old_host text := 'https://nextquark-dashboard.vercel.app';
  r record;
BEGIN
  -- pg_cron jobs
  FOR r IN SELECT jobid, jobname, command FROM cron.job WHERE command LIKE '%' || old_host || '%' LOOP
    PERFORM cron.alter_job(r.jobid, command := replace(r.command, old_host, new_host));
    RAISE NOTICE 'cron % -> %', r.jobname, new_host;
  END LOOP;
  -- trigger / helper functions that call the dashboard with pg_net
  FOR r IN SELECT p.oid, n.nspname, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'cron', 'net', 'extensions')
             AND p.prokind = 'f' AND p.prosrc LIKE '%' || old_host || '%' LOOP
    EXECUTE replace(pg_get_functiondef(r.oid), old_host, new_host);
    RAISE NOTICE 'function %.% -> %', r.nspname, r.proname, new_host;
  END LOOP;
END $$;

-- Check: every row here still points at the old host. Expect no rows.
SELECT 'cron' AS kind, jobname AS name FROM cron.job
 WHERE command LIKE '%https://nextquark-dashboard.vercel.app%'
UNION ALL
SELECT 'function', n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'cron', 'net', 'extensions')
   AND p.prokind = 'f' AND p.prosrc LIKE '%https://nextquark-dashboard.vercel.app%';
