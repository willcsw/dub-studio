-- Account deletion (App Store requirement): the member row is anonymised and
-- kept (comments and jobs reference it), and deleted_at marks it as never
-- reusable. The Supabase Auth user is deleted.
alter table public.dub_members add column if not exists deleted_at timestamptz;
