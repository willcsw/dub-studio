# Server-side Job Running Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Jobs advance on the server through a self-chaining Vercel Queues topic, so no page needs to be open.

**Architecture:** A pure function maps each `advanceJob` result to "send next message now / after N s / stop". A queue consumer runs one chunk per message and sends the next. Every place a job becomes `running` goes through one engine helper that stamps a fresh `run_token` on the job and sends the first message; messages carrying a stale token are dropped, so there is only ever one live chain per job. The web page only polls.

**Tech Stack:** Next.js 16.5 App Router, `@vercel/queue`, Supabase, Node test runner via `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-26-server-side-jobs-design.md`

## Global Constraints
- Topic name `dub-advance`; send region `hnd1`.
- Consumer `maxDuration = 300`; `advanceJob` budget stays `WORK_BUDGET_MS = 240_000`, `LEASE_MS = 290_000`.
- Consumer acknowledges (stops retrying) after 5 deliveries.
- Safety net re-kicks jobs `running`, no live lease, `updated_at` older than 15 minutes.
- Read `node_modules/next/dist/docs/` and `node_modules/@vercel/queue` README before writing route code.
- If Queues is unavailable on the `willcsws-projects` plan, stop and report to Will.

## Review Focus
1. Retry pressed while a chain is mid-chunk → old chain must stop after its chunk; exactly one chain continues (token check, Task 2).
2. Same message delivered twice → second delivery must not fork the chain (idempotency key `jobId:token:seq`, Task 2).
3. ElevenLabs/DeepSeek backoff (`waiting`, `failed` + `willRetry`) → next message delayed by `waitMs`, never a tight loop (Task 1 tests).
4. Job deleted while queued → consumer acknowledges and stops, no throw loop (Task 2: `advanceJob` throws "Job not found" → treat as stop).
5. Page open while job runs in background → page shows live progress without calling `/advance` (Task 3).

---

### Task 1: Decision function

**Files:**
- Create: `src/lib/pipeline/chain.ts`
- Test: `src/lib/pipeline/chain.test.ts`
- Modify: `package.json` (devDependency `tsx`, script `"test": "tsx --test src/**/*.test.ts"`)

**Interfaces:**
- Produces: `nextDelay(result: AdvanceResult): number | null` — seconds until the next message, `null` = stop.

- [ ] **Step 1: Write failing tests** asserting:
  `progress` → `0`; `waiting` waitMs 12_300 → `13`; `failed` willRetry true → `5`; `failed` willRetry false → `null`; `idle` → `null`; `busy` → `30`; `waiting` waitMs 0 or negative → `1`.
- [ ] **Step 2:** `npm test` → FAIL (module missing).
- [ ] **Step 3:** Implement `nextDelay` (`Math.max(1, Math.ceil(waitMs/1000))` for waiting).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit.

### Task 2: Queue runner, token, kick-off

**Files:**
- Create: `supabase/migrations/0002_run_token.sql` (`alter table dub_jobs add column if not exists run_token text;`) — apply via Supabase Management API `POST /v1/projects/kbzktczyrzkafmuvyeyh/database/query`.
- Create: `src/lib/pipeline/runner.ts`
- Create: `src/app/api/queues/advance/route.ts`
- Modify: `src/lib/pipeline/engine.ts` (`retryStep`, `redoFrom`, `markLineEdited` end with `startRunning`), `src/app/api/jobs/[id]/start/route.ts:21`, `src/app/api/jobs/link/route.ts:53`, `src/lib/pipeline/types.ts` (`Job.run_token`), `vercel.json`, `package.json` (`@vercel/queue`).

**Interfaces:**
- Consumes: `nextDelay` (Task 1), `advanceJob` (existing).
- Produces:
  - `type ChainMessage = { jobId: string; token: string; seq: number }`
  - `startRunning(jobId: string, patch?: Record<string, unknown>): Promise<void>` — one update setting `status: "running"`, new `run_token` (`crypto.randomUUID()`), plus `patch`; then `send` seq 0.
  - `kickJob(jobId: string): Promise<void>` — new token + send, without touching status (used by safety net).
  - `runChunk(msg: ChainMessage): Promise<void>` — drop if job missing or `run_token !== msg.token`; else `advanceJob`; re-check token; `nextDelay`; if not null, `send({...msg, seq: seq+1}, { delaySeconds, idempotencyKey: \`${jobId}:${token}:${seq+1}\` })`. Logs `[runner] job step state ms`.

- [ ] **Step 1:** Apply migration; verify column exists via a `select run_token` query.
- [ ] **Step 2:** Implement runner + consumer (`handleCallback(runChunk, { retry })`, ack after 5 deliveries); register `experimentalTriggers: [{ type: "queue/v2beta", topic: "dub-advance" }]` for `src/app/api/queues/advance/route.ts`.
- [ ] **Step 3:** Route all "becomes running" writes through `startRunning`; `markLineEdited` only when status isn't `uploading`.
- [ ] **Step 4:** `npx tsc --noEmit && npm run lint && npm test && npm run build` → all pass.
- [ ] **Step 5:** Commit.

### Task 3: Page polls; safety net; docs

**Files:**
- Modify: `src/app/studio/jobs/[id]/page.tsx` (remove `run`/`runner`; poll `load()` every 4 s while status is `running`, and on `visibilitychange`; show "This keeps running after you close the page.")
- Modify: `src/app/api/keepalive/route.ts` (find stale running jobs → `kickJob`)
- Modify: `README.md` (how jobs run)

- [ ] **Step 1:** Implement; `npx tsc --noEmit && npm run lint && npm run build` → pass.
- [ ] **Step 2:** Commit and push to `main` (Vercel deploys production).

### Task 4: Production verification
- [ ] Confirm deployment succeeded and the queue trigger is registered (build logs / `vercel inspect`).
- [ ] Create a short test job via the API (upload a ≤30 s Chinese clip), never call `/advance`, poll GET until `done`. Expected: `done` within a few minutes.
- [ ] Retry path: `POST /retry {"step":"assemble","mode":"redo"}` on that job, no page open → back to `done`.
- [ ] Runtime logs: one `[runner]` line per chunk, no duplicate seq for one token.
- [ ] Delete the test job.
