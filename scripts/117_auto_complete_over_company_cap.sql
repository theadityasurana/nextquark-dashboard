-- Pending roles that the per-company cap (115) would never start now move to
-- Completed on their own instead of sitting in Pending forever.
--
-- A candidate with companyMaxPer180d (default 5) real submissions to a company in
-- the last 180 days gets no more started there. Their remaining pending roles at
-- that company are marked completed with auto_completed = true (nothing was
-- submitted; same marker as 098 and 113). auto_completed rows do not count toward
-- the cap, so this never cascades. Rows with no company_name are untouched.
--
-- Extends the sweep that already runs every minute (cron job
-- auto-complete-duplicates), so no new job.

CREATE OR REPLACE FUNCTION auto_complete_duplicate_pending()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  n integer;
  m integer;
  prefs jsonb;
  cap integer;
BEGIN
  SELECT ui_preferences INTO prefs FROM settings LIMIT 1;
  cap := COALESCE((prefs->>'companyMaxPer180d')::INT, 5);

  -- 1. Same job already submitted for this candidate (migration 113).
  UPDATE live_application_queue c
     SET status = 'completed',
         completed_at = COALESCE(c.completed_at, now()),
         auto_completed = true,
         lease_owner = NULL,
         lease_expires_at = NULL
   WHERE c.status = 'pending'
     AND c.job_url IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM live_application_queue o
        WHERE o.id <> c.id
          AND o.user_id = c.user_id
          AND o.job_url = c.job_url
          AND o.status = 'completed'
          AND o.auto_completed IS NOT TRUE);
  GET DIAGNOSTICS n = ROW_COUNT;

  -- 2. Candidate is already at the company cap (migration 115).
  IF cap > 0 THEN
    UPDATE live_application_queue c
       SET status = 'completed',
           completed_at = COALESCE(c.completed_at, now()),
           auto_completed = true,
           last_error = NULL, error_message = NULL,
           lease_owner = NULL,
           lease_expires_at = NULL
     WHERE c.status = 'pending'
       AND c.lease_owner IS NULL
       AND c.company_name IS NOT NULL AND btrim(c.company_name) <> ''
       AND (SELECT COUNT(*) FROM live_application_queue p
             WHERE p.user_id = c.user_id
               AND lower(btrim(p.company_name)) = lower(btrim(c.company_name))
               AND p.status = 'completed' AND p.auto_completed IS NOT TRUE
               AND p.completed_at > now() - interval '180 days') >= cap;
    GET DIAGNOSTICS m = ROW_COUNT;
    n := n + m;
  END IF;

  RETURN n;
END;
$$;
