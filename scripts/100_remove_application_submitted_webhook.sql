-- Remove the "application submitted" email webhook entirely.
-- Every insert into live_application_queue (~1,100/day) called Vercel
-- /api/webhooks/application-submitted, which only read a setting (emails were
-- off) and returned. The route is deleted; drop the trigger, its function, the
-- toggle column and the email template.
DROP TRIGGER IF EXISTS on_application_submitted ON public.live_application_queue;
DROP FUNCTION IF EXISTS public.trigger_application_submitted_webhook();
ALTER TABLE public.settings DROP COLUMN IF EXISTS application_submitted_emails_enabled;
DELETE FROM public.email_templates WHERE trigger_type = 'application_submitted';
