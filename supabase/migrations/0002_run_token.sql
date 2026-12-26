-- Server-side job runner: each run of a job's queue chain carries this token.
-- Starting or restarting a job writes a new one, so messages from an older
-- chain are ignored and only one chain advances a job.
alter table public.dub_jobs add column if not exists run_token text;
