-- Payments already announced by the admin "payment received" push (dashboard cron admin-notify), so each is sent once.
create table if not exists public.admin_notified_payments (
  payment_id text primary key,
  notified_at timestamptz not null default now()
);
alter table public.admin_notified_payments enable row level security;
