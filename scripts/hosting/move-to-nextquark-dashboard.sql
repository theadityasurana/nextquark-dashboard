-- Move every database cron and function call from the old admin hosts to the new Vercel account
-- (https://nextquark-dashboard.vercel.app), 2026-12-07. Run in the Supabase SQL editor.
-- Undo: swap the two URLs in new_host / old_hosts and run again (old host: https://admin.nextquark.in).
DO $$
DECLARE
  new_host  text   := 'https://nextquark-dashboard.vercel.app';
  old_hosts text[] := ARRAY['https://admin.nextquark.in', 'https://nextquark-admin.vercel.app'];
  h text; r record; def text;
BEGIN
  FOREACH h IN ARRAY old_hosts LOOP
    -- pg_cron jobs (dispatch, keep-alive, admin-notify, job sync, ...)
    FOR r IN SELECT jobid, jobname, command FROM cron.job WHERE command LIKE '%' || h || '%' LOOP
      PERFORM cron.alter_job(r.jobid, command := replace(r.command, h, new_host));
      RAISE NOTICE 'cron % -> %', r.jobname, new_host;
    END LOOP;
    -- trigger / helper functions that call the dashboard with pg_net
    FOR r IN SELECT p.oid, n.nspname, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'cron', 'net', 'extensions')
               AND p.prokind = 'f' AND p.prosrc LIKE '%' || h || '%' LOOP
      def := pg_get_functiondef(r.oid);
      EXECUTE replace(def, h, new_host);
      RAISE NOTICE 'function %.% -> %', r.nspname, r.proname, new_host;
    END LOOP;
  END LOOP;
END $$;

-- Check: every row here still points at an old host. Expect no rows.
-- (Database Webhooks made in the dashboard keep their URL in trigger arguments; they show as kind = trigger
--  and need re-creating under Database > Webhooks with the new URL.)
SELECT 'cron' AS kind, jobname AS name FROM cron.job
 WHERE command ~ 'admin\.nextquark\.in|nextquark-admin\.vercel\.app'
UNION ALL
SELECT 'function', n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.prosrc ~ 'admin\.nextquark\.in|nextquark-admin\.vercel\.app'
UNION ALL
SELECT 'trigger', c.relname || '.' || t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
 WHERE NOT t.tgisinternal AND encode(t.tgargs, 'escape') ~ 'admin\.nextquark\.in|nextquark-admin\.vercel\.app';
