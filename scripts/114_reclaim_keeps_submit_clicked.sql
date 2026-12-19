-- A run that clicked Submit and then lost its worker (function cut off, lease
-- expired) was written as "Worker stopped mid-run; lease expired". That text
-- hides that Submit happened, so the confirmation-email check (which only looks
-- at failed rows whose error says Submit was clicked) never settled them and
-- real submissions sat in Failed.
--
-- reclaim_expired_leases now keeps the "Submit was clicked" wording for those
-- rows. Rows that never reached Submit keep the old text.

CREATE OR REPLACE FUNCTION reclaim_expired_leases()
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n INT;
  retries_on BOOLEAN;
BEGIN
  SELECT COALESCE((ui_preferences->>'retriesEnabled')::BOOLEAN, TRUE) INTO retries_on FROM settings LIMIT 1;
  UPDATE live_application_queue q
     SET status = CASE
                    WHEN retries_on IS NOT TRUE THEN 'failed'
                    WHEN COALESCE(q.attempt_count, 0) >= COALESCE(q.max_attempts, 3) THEN 'failed'
                    ELSE 'pending'
                  END,
         completed_at = CASE WHEN retries_on IS NOT TRUE OR COALESCE(q.attempt_count, 0) >= COALESCE(q.max_attempts, 3) THEN now() ELSE q.completed_at END,
         last_error = CASE
                        WHEN EXISTS (SELECT 1 FROM application_logs l
                                      WHERE l.application_id = q.id
                                        AND l.message ILIKE '%clickSubmitButton: clicked=true%')
                        THEN 'Submission not confirmed: Submit was clicked, but the run was cut off before it could confirm'
                        ELSE 'Worker stopped mid-run; lease expired'
                      END,
         lease_owner = NULL, lease_expires_at = NULL
   WHERE (q.lease_owner IS NOT NULL AND q.lease_expires_at <= now())
      OR (q.status = 'processing' AND q.lease_owner IS NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- Existing rows: let the email check look at the ones that did click Submit.
UPDATE live_application_queue q
   SET last_error = 'Submission not confirmed: Submit was clicked, but the run was cut off before it could confirm'
 WHERE q.status = 'failed'
   AND q.last_error = 'Worker stopped mid-run; lease expired'
   AND EXISTS (SELECT 1 FROM application_logs l
                WHERE l.application_id = q.id
                  AND l.message ILIKE '%clickSubmitButton: clicked=true%');
