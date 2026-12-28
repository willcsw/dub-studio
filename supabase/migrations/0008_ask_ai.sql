-- Ask AI: answers are comments written by "PodBridge AI" (no member author).
alter table public.dub_comments alter column author_id drop not null;
alter table public.dub_comments add column if not exists is_ai boolean not null default false;
alter table public.dub_comments add column if not exists ai_model text;
alter table public.dub_comments drop constraint if exists dub_comments_author;
alter table public.dub_comments add constraint dub_comments_author check (is_ai or author_id is not null);

-- 'pending' while an answer is being written, 'failed' when it couldn't be.
alter table public.dub_comment_threads add column if not exists ai_status text check (ai_status in ('pending', 'failed'));
alter table public.dub_comment_threads add column if not exists ai_requested_at timestamptz;

-- One row per question asked (reserved before the model is called): the daily cap and a log.
create table if not exists public.dub_ai_asks (
  id          bigint generated always as identity primary key,
  member_id   uuid not null references public.dub_members (id) on delete cascade,
  thread_id   uuid references public.dub_comment_threads (id) on delete set null,
  answer      text,
  model       text,
  created_at  timestamptz not null default now()
);
create index if not exists dub_ai_asks_member_day on public.dub_ai_asks (member_id, created_at);
alter table public.dub_ai_asks enable row level security;
grant all on public.dub_ai_asks to service_role;
grant usage, select on sequence public.dub_ai_asks_id_seq to service_role;
