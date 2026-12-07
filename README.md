# Dub Studio

Upload a Russian or Chinese audio/video file and get it dubbed into the other
language:

```
upload → transcribe → translate → AI review → voice → combine
         ElevenLabs   Claude      Claude      ElevenLabs  (in-app)
```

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

Processing is driven by the job page: while it is open, the browser calls
`POST /api/jobs/:id/advance` repeatedly. Each call works for up to four
minutes (inside Vercel's 300-second limit), saves its progress, and returns.
If you close the page, the job simply waits and continues from the same point
when someone opens it again. A short lock (`lease_until`) stops two open tabs
from working on the same job at once.

## Data model

| Table | One row per | Holds |
|---|---|---|
| `dub_jobs` | uploaded file | languages, status, file paths, duration, who made it |
| `dub_steps` | step per job | status, attempts, last error, next retry time, summary (`meta`) |
| `dub_segments` | transcript line | start/end time, speaker, source text, draft translation, final (reviewed or edited) text, review verdict + note, generated audio path, length and speed |

Files in the `dub` bucket: `jobs/<id>/original.<ext>`,
`jobs/<id>/lines/<n>.wav` (one per line), `jobs/<id>/output.wav`.

## Where to change things

| What | Where |
|---|---|
| Languages (add English etc.) | `src/config/languages.ts` |
| Models, voice, retries, batch size | `src/config/pipeline.ts` / env vars |
| Translation and review instructions | `src/lib/pipeline/steps.ts` |
| How lines are split | `src/lib/pipeline/segment.ts` |

## Limits to know

- **Upload size:** Supabase's free plan caps uploads at 50 MB. For video,
  extracting the audio first (e.g. to MP3) keeps files small. Raise the bucket
  limit and `NEXT_PUBLIC_MAX_UPLOAD_MB` on a paid plan.
- **Timing:** each line is placed at its original start time. Lines that run
  long are re-voiced up to 1.2× faster; if still too long, the next line starts
  after it (shown as "Runs Xs long" and "up to Ns behind").
- **Output** is a WAV audio track (24 kHz mono). Combining it with the video is
  not done in-app.
- **Access:** one shared passcode. Anyone with it can see and delete all jobs.
