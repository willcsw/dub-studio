-- Invite-only email sign-in. A member row = an invited person; their id is the
-- Supabase auth user id. Removing someone sets removed_at (soft delete).
create table if not exists public.dub_members (
  id          uuid primary key,
  email       text not null unique check (email = lower(email)),
  name        text not null check (char_length(name) between 1 and 60),
  role        text not null default 'member' check (role in ('admin', 'member')),
  invited_by  uuid references public.dub_members (id),
  created_at  timestamptz not null default now(),
  removed_at  timestamptz
);
alter table public.dub_members enable row level security;

-- Sign-in throttling: one row per code sent and per failed code entry.
create table if not exists public.dub_auth_attempts (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('start', 'verify_fail')),
  email       text not null,
  ip          text,
  created_at  timestamptz not null default now()
);
create index if not exists dub_auth_attempts_email on public.dub_auth_attempts (email, kind, created_at);
create index if not exists dub_auth_attempts_ip on public.dub_auth_attempts (ip, kind, created_at);
alter table public.dub_auth_attempts enable row level security;

alter table public.dub_jobs add column if not exists owner_id uuid references public.dub_members (id);

-- Tables created through the SQL API don't inherit the usual grants; the
-- server uses the service_role.
grant all on public.dub_members, public.dub_auth_attempts to service_role;
grant usage, select on sequence public.dub_auth_attempts_id_seq to service_role;
