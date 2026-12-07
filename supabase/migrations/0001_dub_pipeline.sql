-- Dub Studio: minimal storage for the dubbing pipeline.
--
--   dub_jobs      one row per uploaded file
--   dub_steps     one checkpoint row per pipeline step per job
--   dub_segments  one row per transcript line: timing, source text,
--                 translation, review result and generated audio
--   storage bucket "dub": original upload, per-line audio, final output
--
-- Only the server (service role) touches these. RLS is on with no policies.

create table if not exists public.dub_jobs (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     text,
  title          text not null check (char_length(title) between 1 and 200),
  source_lang    text not null,
  target_lang    text not null check (target_lang <> source_lang),
  voice_id       text,
  status         text not null default 'uploading'
                 check (status in ('uploading', 'running', 'paused', 'done')),
  original_path  text,
  original_name  text,
  original_mime  text,
  original_bytes bigint,
  duration_s     numeric(10, 3),
  output_path    text,
  -- Simple lock so only one worker advances a job at a time.
  lease_until    timestamptz
);

create index if not exists dub_jobs_created_at_idx on public.dub_jobs (created_at desc);

create table if not exists public.dub_steps (
  job_id          uuid not null references public.dub_jobs (id) on delete cascade,
  step            text not null
                  check (step in ('transcribe', 'translate', 'review', 'synthesize', 'assemble')),
  position        smallint not null,
  status          text not null default 'pending'
                  check (status in ('pending', 'running', 'done', 'failed')),
  attempts        integer not null default 0,
  error           text,
  next_attempt_at timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz,
  meta            jsonb not null default '{}'::jsonb,
  primary key (job_id, step)
);

create table if not exists public.dub_segments (
  id             uuid primary key default gen_random_uuid(),
  job_id         uuid not null references public.dub_jobs (id) on delete cascade,
  idx            integer not null,
  start_s        numeric(10, 3) not null,
  end_s          numeric(10, 3) not null,
  speaker        text,
  source_text    text not null,
  -- translate step
  draft_text     text,
  -- review step (or a human edit): the text that gets spoken
  final_text     text,
  review_status  text check (review_status in ('ok', 'fixed', 'flagged')),
  review_note    text,
  human_edited   boolean not null default false,
  -- synthesize step
  tts_status     text check (tts_status in ('done', 'skipped')),
  tts_path       text,
  tts_duration_s numeric(10, 3),
  tts_speed      numeric(4, 2),
  updated_at     timestamptz not null default now(),
  unique (job_id, idx)
);

alter table public.dub_jobs     enable row level security;
alter table public.dub_steps    enable row level security;
alter table public.dub_segments enable row level security;

grant select, insert, update, delete on public.dub_jobs, public.dub_steps, public.dub_segments to service_role;

-- Private storage bucket. 50 MB matches Supabase's free-plan upload limit;
-- raise it (and NEXT_PUBLIC_MAX_UPLOAD_MB) on a paid plan.
insert into storage.buckets (id, name, public, file_size_limit)
values ('dub', 'dub', false, 52428800)
on conflict (id) do nothing;
