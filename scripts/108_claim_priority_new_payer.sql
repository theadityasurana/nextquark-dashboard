-- Queue priority, top tier: people who JUST paid.
--   priorityNewPayerFirst  (default on)  applications of someone whose first payment was within the
--                          last priorityNewPayerHours (default 24) start before everything else,
--                          whatever their plan, so a new customer sees Iris working right away.
-- Below that tier the 107 rules apply: paying people, then higher plans, then turns.
-- "Paid at" is profiles.subscription_start_date (set once, at the first payment; renewals keep it)
-- or the Lifetime grant time, whichever is later.
DROP FUNCTION IF EXISTS public.claim_applications(text, integer);
CREATE OR REPLACE FUNCTION public.claim_applications(p_worker text, p_lease_seconds integer DEFAULT 300, p_max integer DEFAULT NULL)
 RETURNS TABLE(id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  prefs JSONB;
  cap INT;
  slots INT;
BEGIN
  SELECT ui_preferences INTO prefs FROM settings LIMIT 1;
  IF COALESCE((prefs->>'autoStart')::BOOLEAN, FALSE) IS NOT TRUE THEN RETURN; END IF;
  cap := COALESCE((prefs->>'maxConcurrent')::INT, 5);

  PERFORM pg_advisory_xact_lock(hashtext('claim_applications'));

  SELECT cap - COUNT(*) INTO slots FROM live_application_queue q
    WHERE q.lease_owner IS NOT NULL AND q.lease_expires_at > now();
  -- The worker passes how many browsers Kernel really has free right now.
  IF p_max IS NOT NULL THEN slots := LEAST(slots, p_max); END IF;
  IF slots <= 0 THEN RETURN; END IF;

  RETURN QUERY
  UPDATE live_application_queue q
     SET status = 'processing', started_at = now(), attempt_count = COALESCE(q.attempt_count, 0) + 1,
         lease_owner = p_worker, lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         next_attempt_at = NULL
   WHERE q.id IN (
     SELECT d.id FROM (
       SELECT c.id, c.is_premium, c.created_at,
              (c.is_premium IS TRUE AND GREATEST(pr.subscription_start_date, lm.granted_at) > now() - make_interval(hours => COALESCE((prefs->>'priorityNewPayerHours')::INT, 24))) AS new_payer,
              GREATEST(pr.subscription_start_date, lm.granted_at) AS paid_at,
              CASE lower(coalesce(pr.subscription_plan, '')) WHEN 'ultra' THEN 4 WHEN 'pro' THEN 3 WHEN 'starter' THEN 2 WHEN 'trial' THEN 1
                   ELSE CASE WHEN c.is_premium THEN 2 ELSE 0 END END AS plan_rank,
              -- Running applications count toward a candidate's turn, so the
              -- round-robin also accounts for what they already have going.
              ROW_NUMBER() OVER (PARTITION BY c.user_id ORDER BY c.created_at ASC)
                + (SELECT COUNT(*) FROM live_application_queue a
                    WHERE a.user_id = c.user_id AND a.lease_owner IS NOT NULL AND a.lease_expires_at > now()) AS turn
         FROM live_application_queue c
         LEFT JOIN profiles pr ON pr.id = c.user_id
         LEFT JOIN web_lifetime_members lm ON lm.user_id = c.user_id
        WHERE c.status = 'pending'
          AND (c.next_attempt_at IS NULL OR c.next_attempt_at <= now())
          AND (COALESCE((prefs->>'premiumOnly')::BOOLEAN, FALSE) IS NOT TRUE OR c.is_premium)
          -- Auto-start by ATS (dashboard → Live queue): autoStartAts absent = every
          -- ATS; otherwise only job URLs on the chosen ATS hosts, plus "other"
          -- (none of the known hosts) when that is chosen. The rest wait for a
          -- manual Start.
          AND (
            jsonb_typeof(prefs->'autoStartAts') IS DISTINCT FROM 'array'
            OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(prefs->'autoStartHosts', '[]'::jsonb)) h
                        WHERE c.job_url ILIKE '%' || h || '%')
            OR (COALESCE((prefs->>'autoStartOther')::BOOLEAN, FALSE)
                AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(prefs->'autoStartAllHosts', '[]'::jsonb)) h
                                 WHERE c.job_url ILIKE '%' || h || '%'))
          )
          -- This job has not already gone through for them.
          AND NOT EXISTS (
            SELECT 1 FROM live_application_queue o
             WHERE o.id <> c.id AND o.user_id = c.user_id AND o.job_url = c.job_url AND o.status = 'completed')
          -- And is not running right now under another row for the same job.
          AND NOT EXISTS (
            SELECT 1 FROM live_application_queue r
             WHERE r.id <> c.id AND r.user_id = c.user_id AND r.job_url = c.job_url
               AND r.lease_owner IS NOT NULL AND r.lease_expires_at > now())
     ) d
     ORDER BY
       CASE WHEN COALESCE((prefs->>'priorityNewPayerFirst')::BOOLEAN, TRUE) AND d.new_payer THEN 0 ELSE 1 END ASC,
       -- Inside that tier the most recent payer goes first.
       CASE WHEN COALESCE((prefs->>'priorityNewPayerFirst')::BOOLEAN, TRUE) AND d.new_payer THEN d.paid_at END DESC NULLS LAST,
       CASE WHEN COALESCE((prefs->>'priorityPaidFirst')::BOOLEAN, TRUE) AND d.is_premium IS NOT TRUE THEN 1 ELSE 0 END ASC,
       CASE WHEN COALESCE((prefs->>'priorityHigherPlanFirst')::BOOLEAN, TRUE) THEN -d.plan_rank ELSE 0 END ASC,
       d.turn ASC, d.is_premium DESC NULLS LAST, d.created_at ASC
     LIMIT slots)
  RETURNING q.id;
END;
$function$;
