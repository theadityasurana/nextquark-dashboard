-- Signup number in the Telegram "New Sign Up" alert.
-- Applied to production 2026-12-18.
--
-- WHY
-- ---
-- notify_new_signup() numbered each alert with nextval('signup_number_seq').
-- That number is a running count of signups ever (deleted accounts are not
-- subtracted, and a rolled-back signup still used a number). On 2026-12-18 it
-- stood at 7,433 while profiles held 6,657 current users.
--
-- DECISION
-- --------
-- Keep the alert as a running signup count, continuing from 7,433 (the
-- sequence's last value), so the Telegram numbering does not jump backwards.
-- It is NOT the current user count: for that, count profiles.
--
-- The number now lives in a one-row counter bumped inside the signup's own
-- transaction, so a rolled-back signup no longer skips a number. Still O(1)
-- per signup (no COUNT(*) scan). A counter failure never blocks a signup.

CREATE TABLE IF NOT EXISTS public.profile_counter (
  id    boolean PRIMARY KEY DEFAULT true CHECK (id),
  total bigint  NOT NULL
);
ALTER TABLE public.profile_counter ENABLE ROW LEVEL SECURITY;  -- no policies: service role / definer only

INSERT INTO public.profile_counter (id, total)
VALUES (true, 7433)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.notify_new_signup()
RETURNS TRIGGER AS $$
DECLARE
  total_users bigint;
  ts text := to_char(NOW() AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM');
BEGIN
  BEGIN
    UPDATE public.profile_counter SET total = total + 1 WHERE id RETURNING total INTO total_users;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'profile_counter increment failed: %', SQLERRM;
  END;

  PERFORM send_dev_telegram(
    '👤 *New Sign Up*' || chr(10) || chr(10)
    || '• Name: ' || COALESCE(NEW.full_name, CONCAT(NEW.first_name, ' ', NEW.last_name), 'Unknown') || chr(10)
    || '• Email: ' || COALESCE(NEW.email, '') || chr(10)
    || '• Time: ' || ts || chr(10)
    || chr(10) || '📊 Total users: *' || COALESCE(total_users::text, '?') || '*'
  );

  IF total_users = ANY (ARRAY[100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 500000, 1000000]) THEN
    PERFORM send_dev_telegram(
      '🎉 *MILESTONE!*' || chr(10) || chr(10)
      || '🚀 Iris just hit *' || total_users || ' users!*' || chr(10)
      || chr(10) || '• Time: ' || ts
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Replaced by profile_counter.
DROP SEQUENCE IF EXISTS public.signup_number_seq;
