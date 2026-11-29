-- Auto-complete free users' pending applications after 120 seconds.
--
-- Controlled by settings.ui_preferences->>'autoCompleteFree' (the
-- "Auto-complete free" switch on the Live Queue page). Off by default, so
-- the cron job does nothing until the switch is turned on.
--
-- Rows completed this way get auto_completed = true. Nothing was submitted
-- for them, so metrics can tell them apart from real submissions.

ALTER TABLE live_application_queue
  ADD COLUMN IF NOT EXISTS auto_completed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION auto_complete_free_pending()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  enabled boolean;
  n integer;
BEGIN
  SELECT COALESCE((ui_preferences->>'autoCompleteFree')::boolean, false)
    INTO enabled
    FROM settings
   WHERE id = 1;

  IF enabled IS NOT TRUE THEN
    RETURN 0;
  END IF;

  UPDATE live_application_queue
     SET status = 'completed',
         completed_at = now(),
         auto_completed = true
   WHERE status = 'pending'
     AND is_premium IS NOT TRUE
     AND created_at <= now() - interval '120 seconds';

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- pg_cron 1.5+ accepts second intervals: rows complete 120-125s after insert.
SELECT cron.unschedule('auto-complete-free')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auto-complete-free');
SELECT cron.schedule('auto-complete-free', '5 seconds', 'SELECT auto_complete_free_pending()');
