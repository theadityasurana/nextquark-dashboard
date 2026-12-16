-- Start new applications only when Kernel really has a free browser.
-- claim_applications used to count only our own leases, so a browser still alive on
-- Kernel (not yet deleted, a warm pool one, or one used by something else on the
-- account) was invisible and the next session was refused: "Kernel rate limit exceeded".
-- The worker now passes p_max = browsers Kernel reports free; the claim never exceeds it.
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
              -- Running applications count toward a candidate's turn, so the
              -- round-robin also accounts for what they already have going.
              ROW_NUMBER() OVER (PARTITION BY c.user_id ORDER BY c.created_at ASC)
                + (SELECT COUNT(*) FROM live_application_queue a
                    WHERE a.user_id = c.user_id AND a.lease_owner IS NOT NULL AND a.lease_expires_at > now()) AS turn
         FROM live_application_queue c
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
     ORDER BY d.turn ASC, d.is_premium DESC NULLS LAST, d.created_at ASC
     LIMIT slots)
  RETURNING q.id;
END;
$function$;
