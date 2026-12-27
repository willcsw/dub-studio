-- Where a job's audio comes from when it isn't uploaded directly (a YouTube
-- link). While original_bytes is null, Transcribe downloads it first.
alter table public.dub_jobs add column if not exists source_url text;
