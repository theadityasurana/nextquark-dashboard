-- Checkout leads can belong to users that no longer exist in auth.users (deleted accounts, still
-- present in Dodo / funnel events). The foreign key made "mark as contacted" fail for them.
alter table public.outreach_contacts drop constraint if exists outreach_contacts_user_id_fkey;
