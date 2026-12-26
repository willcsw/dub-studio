# Server-side job running — design

## Why
A job only advances while someone has its page open: the browser calls
`/api/jobs/:id/advance` in a loop. Closing the tab, locking a phone or sleeping a
laptop stalls the job. This must be fixed before the iPhone app, where apps are
paused as soon as they go to the background.

## Goal
Start a job (upload, podcast link, Retry, Redo, edit a line), close everything,
come back to a finished dub. Web page and future iOS app only *show* progress.

## Non-goals
- No change to what each step does (transcribe … assemble) or to storage.
- No iOS app, no comments (separate projects, in that order).

## Anti-goals
- Two runners working the same job at once, or a chain that multiplies, so
  ElevenLabs/DeepSeek get billed twice.
- A failing job retried forever.

## Approaches considered
1. **Vercel Queues, self-chaining (chosen by Will).** Each message = one
   ~4-minute `advanceJob` chunk; the handler queues the next message based on
   the result. Seconds between chunks, automatic retries, maps 1:1 onto the
   existing `AdvanceResult` states. Public beta.
2. Vercel Workflows: same idea as a durable workflow; more framework than this
   app needs.
3. Supabase pg_cron poking a secret endpoint every minute: up to 1 min gaps,
   logic split across two systems, needs a new secret.

## Design
- **Topic** `dub-advance`, message `{ jobId }`, sent from region `hnd1`.
- **Consumer** `src/app/api/queues/advance/route.ts`: `handleCallback`,
  `maxDuration = 300`, registered in `vercel.json` with
  `experimentalTriggers: [{ type: "queue/v2beta", topic: "dub-advance" }]`.
  It calls the existing `advanceJob(jobId)` and acts on the result:

  | `advanceJob` result | Next message |
  |---|---|
  | `progress` | send now |
  | `waiting` (backoff) | send with `delaySeconds = ceil(waitMs/1000)` |
  | `busy` (another runner holds the lease) | send with delay just past the lease, so a crashed runner's job is picked up; otherwise the holder's chain continues |
  | `idle` (done/paused) or `failed` with `willRetry: false` | stop |
  | `failed` with `willRetry: true` | the step's own backoff applies → treated like `waiting` |
  | handler throws (DB down, etc.) | queue retries with backoff; acknowledge after ~5 deliveries so it doesn't loop forever; the safety net below restarts it |

- **One chain per job.** Every follow-up `send` uses an `idempotencyKey` tied to
  the job's current progress (e.g. job id + step + attempt + chunk counter, or a
  value stored on the job) so duplicate deliveries can't fork the chain. The
  existing lease remains the hard guarantee against double work; per-line
  `tts_status` already prevents re-voicing a line.
- **Kick-off helper** `kickJob(jobId)` (in `src/lib/pipeline/`), called wherever a
  job becomes `running`: upload start, podcast link creation, Retry, Redo, line
  edit (`markLineEdited`).
- **Web job page** stops calling `/advance`; it just refreshes the job (GET) every
  few seconds while open, and on tab focus. The `/advance` route stays for now
  as a manual nudge.
- **Safety net:** the daily `keepalive` schedule also re-kicks any job that is
  `running`, has no live lease and hasn't updated in 15+ minutes.
- **Observability:** log one line per chunk (job, step, result, ms).

## Constraints
- Vercel plan is the personal team `willcsws-projects`; confirm Queues is
  available on it before building. If not, stop and come back to Will.
- Vercel function limit 300 s; `advanceJob` budget stays 240 s.
- Next.js 16.5: check `node_modules/next/dist/docs/` before writing route code.

## Done when
- A new short job, started from the web page and with the tab closed right
  after, reaches `done` on production.
- Retry on a failed step resumes with no page open.
- Logs show no duplicate chunks for one job.

## Left to the builder
Exact idempotency-key scheme, retry policy numbers, how the page's progress
refresh looks, whether to show "running in background" text on the page.
