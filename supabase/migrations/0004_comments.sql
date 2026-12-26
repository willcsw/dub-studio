-- Google-Docs-style comments on a job's transcript.
create table if not exists public.dub_comment_threads (
  id                uuid primary key default gen_random_uuid(),
  job_id            uuid not null references public.dub_jobs (id) on delete cascade,
  side              text not null check (side in ('source', 'target')),
  start_segment_id  uuid references public.dub_segments (id) on delete set null,
  start_offset      integer not null check (start_offset >= 0),
  end_segment_id    uuid references public.dub_segments (id) on delete set null,
  end_offset        integer not null check (end_offset >= 0),
  quote             text not null,
  original_quote    text not null,
  anchor_lost       boolean not null default false,
  status            text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by       uuid references public.dub_members (id),
  resolved_at       timestamptz,
  created_by        uuid not null references public.dub_members (id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists dub_comment_threads_job on public.dub_comment_threads (job_id);
create index if not exists dub_comment_threads_start on public.dub_comment_threads (start_segment_id);
create index if not exists dub_comment_threads_end on public.dub_comment_threads (end_segment_id);

-- A thread whose line was deleted (transcribe redo) keeps its quote and is
-- marked as having lost its place.
create or replace function public.dub_threads_mark_lost() returns trigger language plpgsql as $$
begin
  if (new.start_segment_id is null or new.end_segment_id is null) and not new.anchor_lost then
    new.anchor_lost := true;
  end if;
  return new;
end $$;
drop trigger if exists dub_threads_mark_lost on public.dub_comment_threads;
create trigger dub_threads_mark_lost before update on public.dub_comment_threads
  for each row execute function public.dub_threads_mark_lost();

create table if not exists public.dub_comments (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid not null references public.dub_comment_threads (id) on delete cascade,
  author_id   uuid not null references public.dub_members (id),
  body        text not null check (char_length(body) between 1 and 4000),
  mentions    uuid[] not null default '{}',
  created_at  timestamptz not null default now(),
  edited_at   timestamptz
);
create index if not exists dub_comments_thread on public.dub_comments (thread_id, created_at);

create table if not exists public.dub_thread_reads (
  member_id  uuid not null references public.dub_members (id) on delete cascade,
  thread_id  uuid not null references public.dub_comment_threads (id) on delete cascade,
  read_at    timestamptz not null default now(),
  primary key (member_id, thread_id)
);

create table if not exists public.dub_email_log (
  id          bigint generated always as identity primary key,
  event_id    uuid not null,
  to_member   uuid not null,
  created_at  timestamptz not null default now(),
  unique (event_id, to_member)
);
create index if not exists dub_email_log_day on public.dub_email_log (created_at);

alter table public.dub_comment_threads enable row level security;
alter table public.dub_comments enable row level security;
alter table public.dub_thread_reads enable row level security;
alter table public.dub_email_log enable row level security;

grant all on public.dub_comment_threads, public.dub_comments, public.dub_thread_reads, public.dub_email_log to service_role;
grant usage, select on sequence public.dub_email_log_id_seq to service_role;
