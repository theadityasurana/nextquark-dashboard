-- Migration: per-ATS switches for the job sync (Settings → Background jobs).
-- Lever and SmartRecruiters start off. Never-synced SmartRecruiters / Lever
-- boards stay out even when switched on.

ALTER TABLE public.settings
  ADD COLUMN IF NOT EXISTS sync_ats_off text[] NOT NULL DEFAULT '{lever,smartrecruiters}';

-- The companies the scheduled sync covers.
CREATE OR REPLACE FUNCTION public.sync_eligible_companies()
RETURNS TABLE (id uuid, last_synced_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id, c.last_synced_at::timestamptz FROM public.companies c
   WHERE c.ats_type IS NOT NULL AND c.ats_company_id IS NOT NULL
     AND (c.last_synced_at IS NOT NULL OR c.ats_type IN ('greenhouse', 'ashby'))
     AND c.ats_type <> ALL (COALESCE((SELECT s.sync_ats_off FROM public.settings s WHERE s.id = 1),
                                     '{lever,smartrecruiters}'))
$$;

CREATE OR REPLACE FUNCTION public.schedule_company_sync(p_per_day integer DEFAULT 1400, p_window interval DEFAULT '24:00:00')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE n int;
BEGIN
  DELETE FROM job_sync_queue WHERE status = 'pending';
  INSERT INTO job_sync_queue (company_id, scheduled_at, status)
  SELECT c.id,
         now() + p_window * (row_number() OVER (ORDER BY c.last_synced_at NULLS FIRST, c.id) - 1)::float
                 / GREATEST(count(*) OVER (), 1),
         'pending'
    FROM (SELECT * FROM sync_eligible_companies() e
           ORDER BY e.last_synced_at NULLS FIRST, e.id
           LIMIT p_per_day) c;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;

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
      $cmd$SELECT public.schedule_company_sync((SELECT ceil(count(*) / 14.0)::int FROM public.sync_eligible_companies()), interval '24 hours');$cmd$);
    PERFORM cron.alter_job(job_id := v_process, schedule := '*/10 * * * *');
    SELECT ceil(count(*) / 14.0)::int INTO v_per_day FROM public.sync_eligible_companies();
    PERFORM public.schedule_company_sync(v_per_day, interval '24 hours');
  ELSE
    PERFORM cron.alter_job(job_id := v_schedule, command :=
      $cmd$SELECT public.schedule_company_sync(1400, interval '6 hours');$cmd$);
    PERFORM cron.alter_job(job_id := v_process, schedule := '*/10 19-23,0-1 * * *');
    DELETE FROM public.job_sync_queue WHERE status = 'pending';
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_sync_ats_off()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT sync_ats_off FROM public.settings WHERE id = 1
$$;

CREATE OR REPLACE FUNCTION public.admin_set_sync_ats(p_ats text, p_on boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
BEGIN
  IF p_ats NOT IN ('greenhouse', 'ashby', 'lever', 'smartrecruiters') THEN RAISE EXCEPTION 'unknown ATS'; END IF;
  UPDATE public.settings
     SET sync_ats_off = CASE WHEN p_on THEN array_remove(sync_ats_off, p_ats)
                             ELSE array_append(array_remove(sync_ats_off, p_ats), p_ats) END
   WHERE id = 1;
  -- Rebuild the queue so the change applies from the next run.
  IF public.admin_sync_spread() THEN
    PERFORM public.admin_set_sync_spread(true);
  ELSE
    DELETE FROM public.job_sync_queue q USING public.companies c
     WHERE q.company_id = c.id AND q.status = 'pending' AND NOT p_on AND c.ats_type = p_ats;
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.sync_eligible_companies() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_sync_ats_off() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_sync_ats(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_eligible_companies() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_sync_ats_off() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_sync_ats(text, boolean) TO service_role;

-- Apply the new defaults to the queue now.
SELECT public.admin_set_sync_spread(public.admin_sync_spread());
