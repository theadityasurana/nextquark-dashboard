-- Migration: "Spread over 2 weeks" switch for the ATS job sync (Settings → Background jobs).
-- On: process-job-sync runs every 10 minutes all day and schedule-sync queues 1/14
-- of all ATS companies per day. Off: the old overnight schedule (1,400 a night).

-- p_all also queues never-synced SmartRecruiters / Lever boards, which the
-- overnight schedule leaves out.
DROP FUNCTION IF EXISTS public.schedule_company_sync(integer, interval);
CREATE OR REPLACE FUNCTION public.schedule_company_sync(
  p_per_day integer DEFAULT 1400, p_window interval DEFAULT '24:00:00', p_all boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE n int;
BEGIN
  DELETE FROM job_sync_queue WHERE status = 'pending';
  INSERT INTO job_sync_queue (company_id, scheduled_at, status)
  SELECT c.id,
         now() + p_window * (row_number() OVER (ORDER BY c.last_synced_at NULLS FIRST, c.id) - 1)::float
                 / GREATEST(count(*) OVER (), 1),
         'pending'
    FROM (SELECT id, last_synced_at FROM companies
           WHERE ats_type IS NOT NULL AND ats_company_id IS NOT NULL
             AND (p_all OR last_synced_at IS NOT NULL OR ats_type IN ('greenhouse', 'ashby'))
           ORDER BY last_synced_at NULLS FIRST, id
           LIMIT p_per_day) c;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_sync_spread()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT schedule = '*/10 * * * *' FROM cron.job WHERE jobname = 'process-job-sync';
$$;

CREATE OR REPLACE FUNCTION public.admin_set_sync_spread(p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE
  v_process bigint; v_schedule bigint; v_per_day int;
BEGIN
  SELECT jobid INTO v_process FROM cron.job WHERE jobname = 'process-job-sync';
  SELECT jobid INTO v_schedule FROM cron.job WHERE jobname = 'schedule-sync';
  IF v_process IS NULL OR v_schedule IS NULL THEN RAISE EXCEPTION 'sync cron jobs not found'; END IF;

  IF p_on THEN
    PERFORM cron.alter_job(job_id := v_schedule, command :=
      $cmd$SELECT public.schedule_company_sync((SELECT ceil(count(*) / 14.0)::int FROM public.companies WHERE ats_type IS NOT NULL AND ats_company_id IS NOT NULL), interval '24 hours', true);$cmd$);
    PERFORM cron.alter_job(job_id := v_process, schedule := '*/10 * * * *');
    SELECT ceil(count(*) / 14.0)::int INTO v_per_day FROM public.companies
      WHERE ats_type IS NOT NULL AND ats_company_id IS NOT NULL;
    PERFORM public.schedule_company_sync(v_per_day, interval '24 hours', true);
  ELSE
    PERFORM cron.alter_job(job_id := v_schedule, command :=
      $cmd$SELECT public.schedule_company_sync(1400, interval '6 hours');$cmd$);
    PERFORM cron.alter_job(job_id := v_process, schedule := '*/10 19-23,0-1 * * *');
    DELETE FROM public.job_sync_queue WHERE status = 'pending';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.schedule_company_sync(integer, interval, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_sync_spread() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_sync_spread(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_company_sync(integer, interval, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_sync_spread() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_sync_spread(boolean) TO service_role;

-- On by default.
SELECT public.admin_set_sync_spread(true);
