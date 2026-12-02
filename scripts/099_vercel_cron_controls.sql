-- Overview › Vercel jobs: pause/resume the pg_cron jobs that call Vercel
-- functions, so a paused job costs no Vercel CPU at all (no invocation).
-- Only these jobs can be toggled; everything else in cron.job is untouchable.

CREATE OR REPLACE FUNCTION public.admin_vercel_crons()
RETURNS TABLE (jobname text, schedule text, active boolean, runs_24h bigint, last_run timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, cron
AS $$
  SELECT j.jobname::text, j.schedule::text, j.active,
         (SELECT count(*) FROM cron.job_run_details d
           WHERE d.jobid = j.jobid AND d.start_time > now() - interval '24 hours'),
         (SELECT max(d.start_time) FROM cron.job_run_details d WHERE d.jobid = j.jobid)
  FROM cron.job j
  WHERE j.jobname IN ('dispatch-applications', 'process-job-sync', 'admin-notify', 'user-platforms')
  ORDER BY j.jobname;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_vercel_cron(p_jobname text, p_active boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, cron
AS $$
DECLARE v_id bigint;
BEGIN
  IF p_jobname NOT IN ('dispatch-applications', 'process-job-sync', 'admin-notify', 'user-platforms') THEN
    RAISE EXCEPTION 'job % cannot be toggled here', p_jobname;
  END IF;
  SELECT jobid INTO v_id FROM cron.job WHERE jobname = p_jobname;
  IF v_id IS NULL THEN RETURN false; END IF;
  PERFORM cron.alter_job(job_id := v_id, active := p_active);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_vercel_crons() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_set_vercel_cron(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_vercel_crons() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_vercel_cron(text, boolean) TO service_role;
