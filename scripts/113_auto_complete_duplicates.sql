-- Auto-complete pending applications that duplicate a job the candidate has
-- already had submitted.
--
-- claim_applications never starts a pending row when the same user already has
-- a 'completed' row for the same job_url, so those rows sat in Pending forever.
-- They now move to Completed with auto_completed = true (nothing was submitted
-- for them, same marker as the "Auto-complete free" switch in 098).
--
-- The earlier completed row must be a real submission (auto_completed is not
-- true); otherwise a free user's auto-completed row would swallow the real
-- application after they upgrade.

CREATE OR REPLACE FUNCTION auto_complete_duplicate_pending()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  n integer;
BEGIN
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
  RETURN n;
END;
$$;

-- Instant path for new rows, so a duplicate never shows as Pending at all.
CREATE OR REPLACE FUNCTION auto_complete_duplicate_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.status = 'pending' AND NEW.job_url IS NOT NULL AND EXISTS (
       SELECT 1 FROM live_application_queue o
        WHERE o.user_id = NEW.user_id
          AND o.job_url = NEW.job_url
          AND o.status = 'completed'
          AND o.auto_completed IS NOT TRUE)
  THEN
    NEW.status := 'completed';
    NEW.completed_at := COALESCE(NEW.completed_at, now());
    NEW.auto_completed := true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_complete_duplicate ON live_application_queue;
CREATE TRIGGER trg_auto_complete_duplicate
  BEFORE INSERT ON live_application_queue
  FOR EACH ROW EXECUTE FUNCTION auto_complete_duplicate_on_insert();

-- Sweep for rows that become duplicates later (a run finishing after its twin
-- was queued). Cheap: only touches pending rows.
SELECT cron.unschedule('auto-complete-duplicates')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auto-complete-duplicates');
SELECT cron.schedule('auto-complete-duplicates', '* * * * *', 'SELECT auto_complete_duplicate_pending()');

-- One-off: clear what is already stuck.
SELECT auto_complete_duplicate_pending();
