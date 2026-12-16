-- One query for the queue's status counts.
-- The dashboard used to run 8 separate count queries on every refresh (about 1,400 a half hour,
-- each waiting its turn on a saturated database). Same numbers, one scan.
CREATE OR REPLACE FUNCTION public.queue_counts(p_premium_only boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'all',               count(*),
    'premium',           count(*) FILTER (WHERE is_premium IS TRUE),
    'freePending',       count(*) FILTER (WHERE status = 'pending' AND is_premium IS NOT TRUE),
    'eligible',          count(*) FILTER (WHERE status = 'pending' AND (NOT p_premium_only OR is_premium IS TRUE)),
    'on_hold',           count(*) FILTER (WHERE on_hold IS TRUE),
    'learning',          count(*) FILTER (WHERE learning IS TRUE),
    'pending',           count(*) FILTER (WHERE status = 'pending'),
    'processing',        count(*) FILTER (WHERE status = 'processing'),
    -- On-hold rows carry status 'completed' but are not real completions; learning ones have their own tab.
    'completed',         count(*) FILTER (WHERE status = 'completed' AND on_hold IS NOT TRUE AND learning IS NOT TRUE),
    'failed',            count(*) FILTER (WHERE status = 'failed'),
    'awaiting_otp',      count(*) FILTER (WHERE status = 'awaiting_otp'),
    'awaiting_captcha',  count(*) FILTER (WHERE status = 'awaiting_captcha'),
    'blocked',           count(*) FILTER (WHERE status = 'blocked')
  ) FROM live_application_queue;
$$;
REVOKE ALL ON FUNCTION public.queue_counts(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_counts(boolean) TO service_role;
