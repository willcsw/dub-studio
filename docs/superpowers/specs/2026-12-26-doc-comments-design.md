# Transcript document view with Google-Docs comments — design

## Why
Will and a friend (later, more reviewers, e.g. native Russian speakers) need to
discuss specific wording in a translation with the context right there: the
original line, the translation, and the conversation about it, side by side.
Will asked for comments that work "exactly like Google Docs". Website first;
the iOS app comes later (its own plan, adversarially reviewed) and must reuse
everything here.

## Goals
1. **Document view** of a job's transcript: original (black) and the
   checked translation (purple) side by side, line by line, with timestamps.
2. **Google-Docs comments** on that view (behaviour below).
3. **Real identities**: email sign-in with an invite list, so comments have
   real names and @mentions/notifications reach people.

## Non-goals
- Suggestion mode / tracked changes.
- Editing the original transcript.
- iOS app.
- Live push (websockets / Supabase Realtime): polling.
- Roles beyond admin/member (decided: every member can do everything).

## Anti-goals
- Anyone outside the invite list can sign in and spend ElevenLabs/DeepSeek credit.
- A removed member keeps access.
- Losing a comment because its line was edited, re-reviewed or re-transcribed.
- Breaking what the job page does today (play a line, edit → re-voice, the
  5 filters all/flagged/fixed/long/edited, AI review notes, retry/redo,
  downloads).
- Locking Will out during rollout.
- Dub Studio exhausting the shared Resend quota (TokenDock uses it too).

## Decisions made with Will
- Sign-in: **email**, link + 6-digit code in one email.
- Built on **Supabase Auth** email OTP (approach 1 of 2).
- Gate: **invite list**; passcode removed.
- Sender: Resend, verified domain **`mail.tokendockhq.com`** (shared; free plan,
  100/day, 3000/month; TokenDock sends ~1/day).
- **Permissions: every member can do everything** (start, redo, delete jobs,
  comment). Only admins manage the invite list.
- **Anchors follow edits like Google Docs**: when the commented words are
  edited, the highlight maps onto the new words; "text has changed" only when
  the commented range is deleted entirely.
- **Also in v1:** resolve/reopen notifications, unread indicator, "copy link to
  comment".
- **First admin: cswbnb@gmail.com** (only admin at launch).

## Approaches considered (sign-in)
1. **Supabase Auth email OTP + Resend SMTP (chosen).** Battle-tested codes,
   expiry and rate limits on the provider side.
2. Home-made magic link on the existing HMAC cookie: smaller, but we'd own
   token security.

## Design

### Identity and sign-in
- **`dub_members`**: `id uuid` (= `auth.users.id`), `email` (unique,
  lowercase), `name` (no CR/LF, ≤ 60), `role` (`admin`|`member`), `invited_by`,
  `created_at`, `removed_at`.
- **Invite = membership**: admin invites (email + name) → server creates the
  Supabase auth user (`auth.admin.createUser`, email confirmed) and the member
  row. Removing sets `removed_at` (soft delete).
- **Supabase calls never use the shared `db()` client.** `signInWithOtp` and
  `verifyOtp` run on a new, short-lived anon-key client created per request
  (`persistSession: false`), so a user session can never leak into the
  service-role client that all queries and the pipeline use.
- **Start** `POST /api/auth/start {email}`: always answers "check your email".
  Sends (`shouldCreateUser: false`) only if an active member row exists.
  App-level throttle: max 3 sends per email per 15 min, 20 per IP per hour
  (counted in a small `dub_auth_attempts` table).
- **Verify** `POST /api/auth/verify {email, code}` and link flow:
  - Email contains a link to `/auth/confirm?token_hash=…` and the 6-digit code.
  - `GET /auth/confirm` renders a page with a **"Sign in" button** that POSTs
    the token (link scanners can't burn it by prefetching).
  - Max 5 failed verifies per email per 15 min, then locked for 15 min.
  - OTP expiry **15 minutes**.
  - On success: server issues **our HMAC session cookie** carrying
    `{ v: 2, memberId, exp }` (30 days), and the same token in the JSON body
    (for the iOS app).
- **Session check on every request**: `sessionFromRequest` accepts the cookie
  *or* `Authorization: Bearer <token>`, verifies the signature, **rejects any
  payload without `v: 2`/`memberId`** (kills old passcode cookies regardless of
  secret), then loads the member row: reject if missing or `removed_at` set.
  `Session = { memberId, email, name, role }` comes from the DB, never the
  token. The proxy does the signature check only (fast); route handlers and
  server pages do the DB check via `withSession` / a page helper.
- **CSRF**: SameSite=Lax cookie plus an `Origin` check on cookie-authenticated
  non-GET requests (Bearer requests exempt).
- **Proxy**: excludes `/login`, `/auth/confirm`, `/api/auth/*`; the `next`
  redirect keeps `pathname + search` (so `?comment=` survives sign-in), only
  same-origin relative paths accepted.
- **Supabase project config** (Management API): custom SMTP
  `smtp.resend.com:465`, user `resend`, a new sending-only Resend key restricted
  to `mail.tokendockhq.com`; sender `Dub Studio <dub@mail.tokendockhq.com>`;
  magic-link template with the confirm link (`{{ .TokenHash }}`) and
  `{{ .Token }}`; site URL `https://dub-studio-zeta.vercel.app`; OTP expiry 900 s.
- **Secrets**: `STUDIO_SESSION_SECRET` becomes required and is set to a **new**
  random value at cut-over; `RESEND_API_KEY` and `SUPABASE_ANON_KEY` added.
  `key()` no longer reads `STUDIO_PASSCODE`.
- **Members page** `/studio/members` (admin only): list, invite, remove.
- **Jobs**: add `owner_id` (member); backfill existing jobs to Will.

### Rollout (no lockout)
1. Deploy the new code with passcode login still enabled behind
   `PASSCODE_LOGIN=1` and the email sign-in live side by side.
2. Seed Will (cswbnb@gmail.com, admin) with a script (`auth.admin.createUser` +
   member row); Will signs in by email on production and confirms.
3. Will invites the friend from the Members page.
4. Remove `PASSCODE_LOGIN` and `STUDIO_PASSCODE` (rotating
   `STUDIO_SESSION_SECRET` signs out all passcode sessions); update README.

### Document view (replaces the transcript list on the job page)
```
┌──────────────────────────────────────────────────────────────────────────┐
│ header, steps, player, downloads, retry  (unchanged, above the document) │
├──────────────────────┬────────────────────────────┬──────────────────────┤
│ Original (black)     │ Translation (purple)        │ Comments margin      │
│ 00:12 娃哈哈…停工。    │ Линии Wahaha в Ханчжоу      │ ┌ Lena · 2h ● ─────┐ │
│                      │ ▓встали▓.  ▶ ✎ ⚑            │ │ too casual?       │ │
│                      │                             │ │ ↳ Will: agreed    │ │
│                      │                             │ │ Reply   ✓ Resolve │ │
│                      │                             │ └───────────────────┘ │
└──────────────────────┴────────────────────────────┴──────────────────────┘
```
- One row per line: timestamp + speaker (outside the selectable text), the
  original text, the translation text, and the existing per-line controls
  (play, edit, review badge/note), also outside the selectable text spans.
- All 5 existing filters stay. Threads on lines hidden by a filter are hidden
  from the margin but still listed (and reachable) in the comments panel.
- Translation text purple (e.g. `#6b21a8`).
- **Narrow screens (< ~1000px):** margin collapses; highlights stay; a
  comment-count chip on the line opens the thread in a bottom sheet.
- Lines with no translation yet (job still running) can be commented on the
  original side only.

### Comment behaviour (Google Docs parity)
- **Anchor:** select text in the original *or* the translation column →
  floating "+ comment" button (and Ctrl/Cmd+Alt+M) → composer in the margin.
  A selection may span several lines but stays on one side. Anchored text gets
  a yellow highlight (stronger when focused).
- **Margin:** threads top-aligned beside their anchor, pushed down to avoid
  overlap; click highlight ↔ focus thread.
- **Thread:** first comment + replies; author, relative time, "(edited)".
  Authors edit/delete their own; deleting the first comment deletes the thread
  (confirm). Admins can delete any.
- **Resolve / reopen:** anyone; resolved threads and highlights hide. A
  "Comments" panel lists threads: open / resolved / all / "for you"
  (mentions me), plus orphaned threads ("text has changed"), with reopen.
- **@mentions:** `@` opens a picker of active members. Stored in the body as a
  token `@[name](member:<uuid>)` and in `mentions uuid[]`. Bodies are rendered
  as plain text with mention chips — never as HTML.
- **Unread indicator:** a dot on threads with comments newer than the
  member's last view of that thread (`dub_thread_reads(member_id, thread_id,
  read_at)`); a count on the "Comments" button; opening/focusing marks read.
- **Copy link to comment:** thread menu copies
  `/studio/jobs/:id?comment=<threadId>`; opening it scrolls to and focuses the
  thread (after sign-in if needed).
- **Live updates:** while the page is visible, poll
  `GET /api/jobs/:id/comments` every 5 s (and on focus); it returns **all**
  threads and comments of the job plus my read markers (small; avoids missed
  deletes/clock problems).

### Anchors: storage and keeping them right
- Thread stores `side`, `start_segment_id`, `start_offset`, `end_segment_id`,
  `end_offset`, `quote`, `anchor_lost`.
- **Offsets = UTF-16 code-unit offsets** (JavaScript string indices) into the
  exact stored string: `source_text` for `side=source`; for `side=target` the
  displayed text `final_text ?? draft_text`. Multi-line `quote` = the selected
  parts joined with `\n`.
- **On create** the server recomputes `quote` from the current DB text using
  the offsets; if it doesn't equal the client's quote (stale page), it searches
  for the client's quote in those lines and uses that position, or rejects with
  "the text changed, select again".
- **Segment FKs** `on delete set null`; a thread whose segment ids become null
  is `anchor_lost` and keeps its `quote`.
- **Re-anchoring (Docs-style mapping):** one function
  `remapAnchors(segmentId, oldText, newText)` maps each affected anchor's
  offsets through a character diff of old→new text (insertions before shift it,
  edits inside grow/shrink the range, Docs behaviour). If the whole range was
  deleted → `anchor_lost = true`. The quote is updated to the new covered text;
  the original quote is kept in `original_quote` for display.
- **Called wherever displayed target text changes**: line edit route (note it
  trims), review step writing `final_text`, translate step writing
  `draft_text` when `final_text` is null.
- **Redo**: transcribe redo → all threads of the job become `anchor_lost`
  (segments deleted). Translate redo → all target-side threads `anchor_lost`
  (new translation is unrelated text). Review redo → target threads on lines
  whose text changes are remapped when the new review writes them. Done in
  `redoFrom`/the steps, not in routes.
- The client clamps out-of-range offsets (never crashes on a bad anchor).

### Notifications (email via Resend, sent with `after()` so they never delay
or fail the request)
- Events: new thread, reply, resolve, reopen. Edits don't notify, except
  newly added mentions in an edit.
- Recipients (active members only, minus the actor, de-duplicated): people
  @mentioned; everyone who already commented in the thread; the job owner for
  new threads on their job.
- Content: job title, quoted text, the comment (all HTML-escaped; names
  stripped of CR/LF), "Open comment" link to the thread.
- **Daily cap**: Dub Studio sends at most 60 notification emails per UTC day
  (counted in a `dub_email_log` table); past the cap, skip and log. Sign-in
  emails are not capped (they go via Supabase SMTP).

### Data model (new)
- `dub_members` (above).
- `dub_comment_threads`: `id`, `job_id` → jobs (cascade), `side`,
  `start_segment_id`/`end_segment_id` → segments (`on delete set null`),
  `start_offset`, `end_offset`, `quote`, `original_quote`, `anchor_lost`,
  `status` (`open`|`resolved`), `resolved_by`, `resolved_at`, `created_by`,
  `created_at`, `updated_at`.
- `dub_comments`: `id`, `thread_id` → threads (cascade), `author_id`, `body`,
  `mentions uuid[]`, `created_at`, `edited_at`.
- `dub_thread_reads`, `dub_auth_attempts`, `dub_email_log`.
- `dub_jobs.owner_id`.
- All access via server routes with the service-role client; RLS on, no
  policies (unchanged posture).

### API (all require a session unless noted)
- No session: `POST /api/auth/start`, `POST /api/auth/verify`,
  `GET /auth/confirm` (page), `POST /api/auth/confirm`. `POST /api/logout`.
- `GET/POST /api/members`, `DELETE /api/members/:id` (admin).
- `GET /api/jobs/:id/comments`, `POST /api/jobs/:id/comments` (new thread),
  `POST /api/comments/threads/:id/replies`, `PATCH /api/comments/threads/:id`
  (resolve/reopen), `POST /api/comments/threads/:id/read`,
  `PATCH|DELETE /api/comments/:id`.

## Constraints
- Next.js 16.5: read `node_modules/next/dist/docs/` before route/page code.
- Supabase free plan; Vercel `hnd1`; secrets only in Vercel env and
  `.env.local`.

## Done when
- Will signs in with an emailed code and with the link (button); an uninvited
  email gets nothing; 6 wrong codes lock the email for 15 min.
- Will invites the friend; the friend signs in; removing the friend ends their
  access on their next request.
- Old passcode cookies are rejected after cut-over.
- On a real job: comment on words in each column, multi-line, reply, @mention,
  resolve, reopen; the other person sees it within ~5 s and gets the emails;
  unread dot shows/clears; copied link opens the focused thread, also when
  signed out first.
- Editing commented words moves the highlight onto the new words; deleting
  them marks the thread "text has changed"; transcribe redo keeps threads as
  orphaned.
- All existing job-page features still work; the queue runner keeps working.
- Unit tests cover `remapAnchors`, session parsing (v2 only), and quote
  verification.

## Left to the builder
Exact purple, breakpoints, margin layout details, mention picker UI, email
HTML styling, relative-time format, keyboard shortcut, diff algorithm choice
(any correct character diff).
