-- Migration: a run whose worker died goes to Failed, not back to Pending, when retries are off.
-- The row's own max_attempts is stamped 3 at creation, so it never reflected the
-- Retries switch on the Live queue (settings.ui_preferences.retriesEnabled).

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
         last_error = 'Worker stopped mid-run; lease expired',
         lease_owner = NULL, lease_expires_at = NULL
   WHERE (q.lease_owner IS NOT NULL AND q.lease_expires_at <= now())
      OR (q.status = 'processing' AND q.lease_owner IS NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
