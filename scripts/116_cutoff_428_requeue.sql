-- A run cut off while waiting for Greenhouse's emailed code was filed as
-- "Submit was clicked, but the run was cut off" and left in Failed. That Submit
-- was answered 428 (code needed): the application was NOT accepted, so it is safe
-- to start again. Only a Submit the portal may really have taken stays failed.
--
-- Also gives every cut-off row a failure class (25 had none).

CREATE OR REPLACE FUNCTION submit_last_status(p_app TEXT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
           substring(l.message FROM 'Submit click: clicked=true \| HTTP status=(\w+)'),
           substring(l.message FROM 'Resubmitted after entering the code \(status (\w+)')
         )
    FROM application_logs l
   WHERE l.application_id::text = p_app
     AND (l.message LIKE '%Submit click: clicked=true | HTTP status=%'
          OR l.message LIKE '%Resubmitted after entering the code (status %')
   ORDER BY l.created_at DESC
   LIMIT 1
$$;

CREATE OR REPLACE FUNCTION reclaim_expired_leases()
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n INT;
  retries_on BOOLEAN;
  r RECORD;
  last_status TEXT;
  attempts INT;
  maxa INT;
BEGIN
  SELECT COALESCE((ui_preferences->>'retriesEnabled')::BOOLEAN, TRUE) INTO retries_on FROM settings LIMIT 1;
  n := 0;
  FOR r IN
    SELECT q.id FROM live_application_queue q
     WHERE (q.lease_owner IS NOT NULL AND q.lease_expires_at <= now())
        OR (q.status = 'processing' AND q.lease_owner IS NULL)
       FOR UPDATE SKIP LOCKED
  LOOP
    last_status := submit_last_status(r.id::text);
    SELECT COALESCE(attempt_count, 0), COALESCE(max_attempts, 3) INTO attempts, maxa FROM live_application_queue WHERE id = r.id;

    IF last_status = '428' THEN
      -- Code needed, application not accepted: start again, whatever the retry switch says.
      UPDATE live_application_queue
         SET status = CASE WHEN attempts >= maxa THEN 'awaiting_otp' ELSE 'pending' END,
             completed_at = CASE WHEN attempts >= maxa THEN now() ELSE completed_at END,
             next_attempt_at = CASE WHEN attempts >= maxa THEN NULL ELSE now() + interval '1 minute' END,
             last_error = 'Run cut off while waiting for the emailed verification code. Submit had not gone through; starting again',
             error_message = 'Run cut off while waiting for the emailed verification code. Submit had not gone through; starting again',
             lease_owner = NULL, lease_expires_at = NULL
       WHERE id = r.id;
    ELSIF last_status IS NOT NULL THEN
      -- A Submit the portal may have accepted: never retried, no confirmation seen.
      UPDATE live_application_queue
         SET status = 'failed', completed_at = now(),
             last_error = 'Submission not confirmed: Submit was clicked, but the run was cut off before it could confirm',
             failure_class = 'timeout',
             failure_cause = 'The run was cut off by the time limit right after Submit, before a confirmation screen showed.',
             failure_action = 'Check the employer''s confirmation email or the job''s application status before retrying: a retry could apply twice.',
             failure_permanent = FALSE, failure_portal_fault = FALSE,
             lease_owner = NULL, lease_expires_at = NULL
       WHERE id = r.id;
    ELSE
      UPDATE live_application_queue
         SET status = CASE WHEN retries_on IS NOT TRUE THEN 'failed'
                           WHEN attempts >= maxa THEN 'failed' ELSE 'pending' END,
             completed_at = CASE WHEN retries_on IS NOT TRUE OR attempts >= maxa THEN now() ELSE completed_at END,
             last_error = 'Worker stopped mid-run; lease expired',
             failure_class = CASE WHEN retries_on IS NOT TRUE OR attempts >= maxa THEN 'timeout' ELSE failure_class END,
             failure_cause = CASE WHEN retries_on IS NOT TRUE OR attempts >= maxa THEN 'The run stopped mid-way (time limit or worker lost) before Submit.' ELSE failure_cause END,
             failure_action = CASE WHEN retries_on IS NOT TRUE OR attempts >= maxa THEN 'Retry it; nothing was submitted.' ELSE failure_action END,
             lease_owner = NULL, lease_expires_at = NULL
       WHERE id = r.id;
    END IF;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- Existing rows stay as they are (no re-queue); they only get a class below.
-- Any other failed row still without a class.
UPDATE live_application_queue q
   SET failure_class = 'timeout',
       failure_cause = 'The run was cut off by the time limit right after Submit, before a confirmation screen showed.',
       failure_action = 'Check the employer''s confirmation email or the job''s application status before retrying: a retry could apply twice.'
 WHERE q.status = 'failed' AND q.failure_class IS NULL
   AND q.last_error ILIKE '%Submit was clicked, but the run was cut off%';

-- Rows the old pattern filed as "LLM provider failed" while the real result was a rejected form.
UPDATE live_application_queue q
   SET failure_class = CASE WHEN q.last_error ILIKE '%validation error%' THEN 'validation' ELSE 'unknown' END,
       failure_cause = CASE WHEN q.last_error ILIKE '%validation error%' THEN 'The form rejected our values after Submit.' ELSE 'Submit was clicked but no confirmation screen appeared.' END,
       failure_action = 'Inspect the run timeline and replay.'
 WHERE q.status = 'failed' AND q.failure_cause ILIKE 'An LLM provider call failed%'
   AND (q.last_error ILIKE '%no confirmation signal%' OR q.last_error ILIKE '%validation error%');
