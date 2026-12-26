# Dub Studio

Upload a Russian or Chinese audio/video file, or paste a podcast link, and get
it dubbed into the other language:

```
upload or link → transcribe → glossary + translate → AI review → voice → combine
                 ElevenLabs   Claude                 Claude      ElevenLabs  (in-app, MP3)
```

Before translating, one pass over the whole transcript writes a short summary
and a glossary of names and terms; translation and review both use it, so a
name is rendered the same way in minute 1 and minute 40. It's shown on the job
page.

**Podcast links:** paste an RSS feed, an Apple Podcasts link or a direct audio
link, pick the episode, and the server downloads it. YouTube, Xiaoyuzhou and
Spotify links aren't supported (they need special downloaders, or the audio
is copy-protected): save the audio and upload it instead.

Each step saves its results before the next one starts, so a failure never
loses earlier work. Temporary errors (rate limits, timeouts) are retried
automatically; anything else pauses the job with the error shown and a
**Retry** button. **Redo** reruns a step (and the ones after it) from scratch.

You can review every line side by side (source, translation, the AI
reviewer's fixes and flags), edit any line, and only that line is re-voiced.
Transcripts can be downloaded as SRT, TXT or JSON at any time.

## Setup

1. **Supabase:** run `supabase/migrations/0001_dub_pipeline.sql` in the SQL
   editor. It creates three tables (`dub_jobs`, `dub_steps`, `dub_segments`)
   and a private storage bucket `dub`. It's safe to run in an existing project
   and safe to run twice.
2. **Environment variables:** copy `.env.example` and fill it in (locally in
   `.env.local`, on Vercel under Settings → Environment Variables).
3. **Deploy:** import the repo in Vercel. Framework preset: **Next.js**.
4. Open the site, sign in with any name + `STUDIO_PASSCODE`.

```bash
npm install
npm run dev
```

## How it runs

Jobs run on the server, so no page has to stay open. Starting a job (upload,
podcast link, Retry, Redo, editing a line) puts a message on the Vercel queue
topic `dub-advance`. Its consumer (`/api/queues/advance`) runs one chunk of
work, up to four minutes inside Vercel's 300-second limit, saves progress, and
queues the next message: right away, after a wait (rate limits, retries), or
not at all once the job is done or needs a person.

- **One chain per job:** each start writes a new `run_token` on the job;
  messages carrying an older token are dropped. A short lock (`lease_until`)
  still stops two chunks running at once.
- **Failures:** a crashed chunk is redelivered with backoff, up to 5 times. The
  daily `keepalive` schedule restarts any job that has been `running` for 15+
  minutes without progress.
- **The job page** just refreshes every few seconds while a job runs.
  `POST /api/jobs/:id/advance` still runs one chunk by hand if ever needed.

## Data model

| Table | One row per | Holds |
|---|---|---|
| `dub_jobs` | uploaded file | languages, status, file paths, duration, who made it |
| `dub_steps` | step per job | status, attempts, last error, next retry time, summary (`meta`; the translate step's holds the glossary) |
| `dub_segments` | transcript line | start/end time, speaker, source text, draft translation, final (reviewed or edited) text, review verdict + note, generated audio path, length and speed |

Files in the `dub` bucket: `jobs/<id>/original.<ext>`,
`jobs/<id>/lines/<n>.wav` (one per line), `jobs/<id>/output.mp3`.

## Where to change things

| What | Where |
|---|---|
| Languages (add English etc.) | `src/config/languages.ts` |
| Models, voice, retries, batch size | `src/config/pipeline.ts` / env vars |
| Translation, glossary and review instructions | `src/lib/pipeline/steps.ts` |
| Podcast link handling | `src/lib/podcast.ts` |
| How lines are split | `src/lib/pipeline/segment.ts` |

## Limits to know

- **Upload size:** Supabase's free plan caps files at 50 MB, for uploads and
  podcast downloads alike. For video, extracting the audio first (e.g. to MP3)
  keeps files small. Raise the bucket limit and `NEXT_PUBLIC_MAX_UPLOAD_MB` on
  a paid plan.
- **Length:** 30 minutes by default (`NEXT_PUBLIC_MAX_DURATION_MIN`). Many
  podcast episodes are longer; raise it if your plans allow. Cost and
  processing time grow with length.
- **Timing:** each line is placed at its original start time. Lines that run
  long are re-voiced up to 1.2× faster; if still too long, the next line starts
  after it (shown as "Runs Xs long" and "up to Ns behind").
- **Output** is an MP3 audio track (24 kHz mono, 64 kbps, ~0.5 MB per minute).
  Combining it with the video is not done in-app.
- **Access:** one shared passcode. Anyone with it can see and delete all jobs.
