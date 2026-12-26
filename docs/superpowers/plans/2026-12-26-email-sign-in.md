# Email Sign-in (Stage 1 of doc comments) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the shared passcode with invite-only email sign-in (link + 6-digit code), real member identities, and an admin Members page — without locking anyone out.

**Architecture:** Supabase Auth only sends and verifies one-time codes (on a fresh anon client per request); on success our server issues its own HMAC token (cookie, and in the JSON body for iOS) carrying `{v:2, memberId, exp}`. Every API request re-loads the member row, so removal is immediate. Passcode login stays behind `PASSCODE_LOGIN=1` until Will confirms email sign-in works, then is removed.

**Tech Stack:** Next.js 16.5 App Router, `@supabase/supabase-js` (existing), Supabase Management API, Resend (SMTP for Supabase), node:test via tsx.

**Spec:** `docs/superpowers/specs/2026-12-26-doc-comments-design.md` (sections "Identity and sign-in", "Rollout", Members page, `owner_id`).

## Global Constraints
- OTP expiry 900 s. Session lifetime 30 days. Token payload `{ v: 2, memberId, exp }`.
- Start throttle: ≤ 3 sends per email per 15 min, ≤ 20 per IP per hour. Verify: 5 failures per email per 15 min → locked 15 min.
- `/api/auth/start` always returns `{ ok: true }` (no enumeration).
- Never call `auth.signInWithOtp`/`verifyOtp` on `db()`; use `authClient()` (new anon client, `persistSession:false`, per call).
- Sender `Dub Studio <dub@mail.tokendockhq.com>`; SMTP `smtp.resend.com:465`, user `resend`.
- First admin: `cswbnb@gmail.com`. Existing jobs' `owner_id` backfilled to that member.
- Names: trimmed, CR/LF removed, ≤ 60 chars. Emails lowercased/trimmed.
- Origin check: non-GET requests authenticated by cookie must have `Origin` equal to the request's own origin; Bearer requests exempt.
- Read `node_modules/next/dist/docs/` before writing pages/route handlers.

## Review Focus
1. A removed member's still-valid cookie → next API call returns 401 (Task 1 test "rejects a removed member").
2. Old passcode cookie after cut-over → rejected (Task 1 test "rejects v1 payload unless PASSCODE_LOGIN=1").
3. Sign-in email link opened by a scanner (GET) → token not consumed; only the button POST verifies (Task 3: confirm page is GET-render + POST-verify; checked manually in Task 5).
4. `?next=` open redirect (`next=//evil.com`) → falls back to `/studio` (Task 3 test "safeNext").
5. Unknown email at start → `{ok:true}` and no email sent (Task 2 test "start does not send to non-members").

---

### Task 1: Session tokens v2 + member-backed sessions

**Files:**
- Modify: `src/lib/auth.ts`, `src/lib/api.ts`, `src/proxy.ts`
- Test: `src/lib/auth.test.ts`

**Interfaces:**
- Produces:
  - `type Session = { memberId: string | null; email: string | null; name: string; role: "admin" | "member" }` (`memberId` null only for legacy passcode sessions while `PASSCODE_LOGIN=1`).
  - `createToken(memberId: string): Promise<{ value: string; maxAge: number }>`
  - `readToken(value: string | undefined): Promise<{ memberId: string } | { legacyName: string } | null>` — signature + exp; v1 `{n}` payloads only when `process.env.PASSCODE_LOGIN === "1"`.
  - `tokenFromRequest(request: Request): string | undefined` — `Authorization: Bearer` first, else cookie.
  - `sessionFromRequest(request: Request, lookup?: (id: string) => Promise<MemberRow | null>): Promise<Session | null>` — default lookup reads `dub_members`; null if missing or `removed_at`.
  - `setSessionCookie(res: Response, token: {value,maxAge})`, `clearSessionCookie(res)`.
  - `key()` uses `STUDIO_SESSION_SECRET` (required); falls back to `session:${STUDIO_PASSCODE}` only while `PASSCODE_LOGIN=1`.
  - `withSession` additionally rejects cookie-authenticated non-GET requests whose `Origin` ≠ request origin (403).

- [ ] **Step 1: Failing tests** (`STUDIO_SESSION_SECRET` set in the test): round-trip `createToken`→`readToken` gives `{memberId}`; tampered signature → null; expired → null; v1 payload → null, and `{legacyName}` when `PASSCODE_LOGIN=1`; `tokenFromRequest` prefers Bearer; `sessionFromRequest` with a lookup returning `removed_at` set → null ("rejects a removed member"), active → session with DB name/role.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement; keep `checkPasscode` for the legacy route. Proxy uses `readToken(tokenFromRequest)`; redirect `next` = `pathname + search`.
- [ ] **Step 4:** `npm test` → PASS; `npx tsc --noEmit` passes after updating `/api/login` to the new cookie helpers (legacy token) and `session.name` users.
- [ ] **Step 5:** Commit.

### Task 2: Database + sign-in service

**Files:**
- Create: `supabase/migrations/0003_members.sql` (`dub_members`, `dub_auth_attempts(id, kind 'start'|'verify_fail', email, ip, created_at)`, `dub_jobs.owner_id uuid references dub_members`), apply via Management API and verify columns.
- Create: `src/lib/signin.ts`, test `src/lib/signin.test.ts`
- Modify: `src/lib/supabase.ts` (add `authClient()` using `SUPABASE_ANON_KEY`)

**Interfaces:**
- Produces:
  - `normalizeEmail(s: unknown): string | null` (lowercase, trimmed, basic shape check).
  - `cleanName(s: unknown): string | null` (trim, strip CR/LF, ≤ 60, non-empty).
  - `isThrottled(counts: { emailStarts: number; ipStarts: number; emailFails: number }, kind: "start" | "verify"): boolean` — limits from Global Constraints.
  - `startSignIn(email: string, ip: string, deps?): Promise<void>` — throttle check, record attempt, send OTP only for active members.
  - `verifySignIn(email: string, code: string, deps?): Promise<{ memberId: string } | { error: "invalid" | "locked" }>` and `verifyTokenHash(tokenHash: string, deps?)` with the same result shape.
  - `deps` = `{ member(email), countAttempts(...), record(...), sendOtp(email), verifyOtp(...) }`, default wired to Supabase.

- [ ] **Step 1: Failing tests:** `normalizeEmail(" A@B.co ")` = `"a@b.co"`, rejects `"nope"`; `cleanName("Lena\r\nBcc: x")` has no CR/LF; `isThrottled` true at 3 email starts / 20 ip starts / 5 fails; "start does not send to non-members" (fake deps, sendOtp not called); start sends for active member; start throttled → no send; verify with 5 recorded fails → `locked` without calling verifyOtp; wrong code → `invalid` and a fail recorded; success → `{memberId}`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3:** Implement; apply migration.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit.

### Task 3: Sign-in routes and pages

**Files:**
- Create: `src/app/api/auth/start/route.ts`, `src/app/api/auth/verify/route.ts`, `src/app/api/auth/confirm/route.ts` (POST token_hash), `src/app/auth/confirm/page.tsx` (shows "Sign in to Dub Studio" button that POSTs), `src/lib/next-path.ts` + test.
- Modify: `src/app/login/page.tsx` (email step → "check your email, enter the 6-digit code" step; passcode form shown only when `NEXT_PUBLIC_PASSCODE_LOGIN === "1"`), `src/components/ui.tsx` Header (name from `/api/me`), create `src/app/api/me/route.ts`.

**Interfaces:**
- Consumes: Task 1 cookie helpers, Task 2 `startSignIn`/`verifySignIn`/`verifyTokenHash`.
- Produces: `safeNext(next: string | null): string` (relative same-origin path only, else `/studio`). Verify/confirm responses: `{ ok: true, token }` + session cookie; errors `{ error }` with 400/429.

- [ ] **Step 1: Failing test** `safeNext`: `"/studio/jobs/1?comment=2"` kept; `"//evil.com"`, `"https://evil.com"`, `null` → `"/studio"`.
- [ ] **Step 2:** `npm test` → FAIL; implement; → PASS.
- [ ] **Step 3:** Implement routes/pages; `npx tsc --noEmit && npm run lint && npm run build` → pass.
- [ ] **Step 4:** Commit.

### Task 4: Members page and job ownership

**Files:**
- Create: `src/app/api/members/route.ts` (GET list active; POST invite `{email,name}` admin-only → `auth.admin.createUser({email, email_confirm:true})` + member row; re-inviting a removed email clears `removed_at`), `src/app/api/members/[id]/route.ts` (DELETE admin-only, can't remove yourself → sets `removed_at`), `src/app/studio/members/page.tsx`, `scripts/seed-admin.ts`.
- Modify: `src/lib/jobs.ts` + both job-creating routes (`createdBy: session.name`, `ownerId: session.memberId`), studio page header link "Members" for admins.

- [ ] **Step 1:** Implement; non-admin POST/DELETE → 403; self-remove → 400.
- [ ] **Step 2:** `npx tsc --noEmit && npm run lint && npm test && npm run build` → pass.
- [ ] **Step 3:** Commit.

### Task 5: Configure services, deploy with passcode still on, verify

- [ ] Create a sending-only Resend key restricted to `mail.tokendockhq.com` (name `dub-studio`); store as `RESEND_API_KEY` in `.env.local` and Vercel (sensitive).
- [ ] Fetch the anon key (Management API `/v1/projects/{ref}/api-keys`) → `SUPABASE_ANON_KEY` in `.env.local` and Vercel.
- [ ] Supabase auth config (`PATCH /v1/projects/{ref}/config/auth`): SMTP as in Global Constraints, sender name/address, `mailer_otp_exp: 900`, `site_url`, magic-link subject "Your Dub Studio sign-in code" and template containing `https://dub-studio-zeta.vercel.app/auth/confirm?token_hash={{ .TokenHash }}` and `{{ .Token }}`.
- [ ] Set `STUDIO_SESSION_SECRET` (new random, sensitive) and `PASSCODE_LOGIN=1`, `NEXT_PUBLIC_PASSCODE_LOGIN=1` on Vercel.
- [ ] Run `scripts/seed-admin.ts` for cswbnb@gmail.com (name "Will"); backfill `owner_id` of all jobs.
- [ ] Merge to `main`, push, wait for Ready.
- [ ] Verify on production: `/api/auth/start` for an unknown email → `{ok:true}`, no Resend log; for Will → Resend log shows delivery; 6 wrong codes → 429 locked; GET `/auth/confirm?token_hash=x` does not consume (renders button); old passcode login still works.
- [ ] **Check in with Will**: he signs in by email (link and/or code) and invites the friend.

### Task 6: Cut-over (after Will confirms)
- [ ] Remove `PASSCODE_LOGIN`, `NEXT_PUBLIC_PASSCODE_LOGIN`, `STUDIO_PASSCODE` from Vercel and `.env.local`; delete `/api/login` route and the passcode form; rotate `STUDIO_SESSION_SECRET`; README sign-in section.
- [ ] `npx tsc --noEmit && npm run lint && npm test && npm run build`; deploy; verify an old passcode cookie → 401 and Will can sign in again.
