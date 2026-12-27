# Dub Studio for iPhone and iPad: design

Status: draft for review · 2026-12-27

## Intent

Dub Studio is a shared workspace for dubbing podcasts and videos between
Chinese and Russian:
1. transcribe;
2. translate;
3. AI review;
4. voice;
5. combine.

The website already does all of this, including a Google-Docs-style
transcript view and comments. The iOS app gives the same workspace a real
iPhone and iPad experience. The point is collaboration with the right
context: reading the original (black) and the translation (purple) side by
side, listening, and commenting on exact words.

Will asked for the app to be **designed as if it were for public use, with
best practice throughout**. For now, though, it is **installed only on
Will's own iPhone with a free Apple ID** (re-signed every 7 days).
Distribution can move to TestFlight or the App Store later without
redesign.

## Goals

- **Sign-in:** the same invited email and 6-digit code as the website. The
  session is kept securely, so Will signs in once.
- **Jobs list:** live status, pull to refresh, delete.
- **Create a job** from:
  - a file (Files app or Photos video);
  - a link (YouTube, RSS, Apple Podcasts, direct audio);
  - the system Share menu ("Share → Dub Studio" from YouTube, Podcasts,
    Safari or Files).
- **Job page:**
  - step progress with Retry and Redo;
  - an audio player for the original and the dub, with background playback
    and lock-screen controls;
  - the transcript document;
  - filters: All / Flagged / AI-fixed / Too long / Edited, each with a count;
  - line playback;
  - editing a line with "Save & re-voice";
  - downloads (SRT / TXT / JSON / MP3) through the share sheet;
  - the "which model did what" credit line.
- **Google-Docs-style comments**, matching the web behaviour:
  - select words in a line, then Comment;
  - highlights;
  - threads with replies;
  - @mentions;
  - edit and delete your own comments;
  - resolve and reopen;
  - unread dots;
  - a comments list;
  - copy link.
- **Settings:**
  - account (name, email);
  - sign out;
  - delete account;
  - privacy policy;
  - support contact;
  - app version.
- **Public-use quality:**
  - accessibility: VoiceOver, Dynamic Type up to accessibility sizes,
    Reduce Motion, sufficient contrast, colour never the only signal;
  - dark mode;
  - every UI string localizable;
  - clear loading, empty, error and offline states;
  - a privacy manifest;
  - no third-party SDKs;
  - the token in the Keychain.

## Non-goals (v1)

- **Push notifications.** They need the paid Apple Developer Program. The
  data model and settings screen leave room for them (see "Later").
- **Universal links** (opening comment emails in the app). They also need
  the paid program. The custom URL scheme was cut too: nothing uses it
  yet.
- **Sharing files through the Share extension.** v1 shares YouTube links
  only; files are uploaded in the app.
- **Android.**
- **The admin Members screen.** Inviting and removing people stays on the
  website.
- **Offline editing or commenting.** Offline is read-only.
- **Multi-line comment selection on iPhone.** Each line is its own text
  view, so a selection stays within one line. Threads that span lines,
  created on the web, are still shown and highlighted correctly.
- **In-app purchases and sign-up.** Accounts remain invite-only.

## Anti-goals (failure even if it "works")

- An app that is mostly a web view. Apple rejects these, and it would lose
  the reasons for building native.
- Any secret or service key shipped in the app. The app only ever holds
  the user's own session token.
- The app needing a different data model or behaviour from the website.
  A comment made on either must look and behave the same on both.
- Backend changes that alter or break the website.

## Constraints

- **Toolchain:** Xcode 16.2 and the iOS 18.3 simulator are installed on
  the Mac. There is no code-signing identity yet: Will signs in to Xcode
  with his Apple ID, giving a free "Personal Team".
  - Free teams can't use Push, Associated Domains (universal links) or
    other paid capabilities.
  - **Keychain sharing between the app and the Share extension must be
    verified in the first task** (see Risks).
- **Backend:** Next.js on Vercel at `https://dub-studio-zeta.vercel.app`.
  - Every route the app needs accepts `Authorization: Bearer <token>`.
  - Writes with a Bearer token skip the browser Origin check
    (`originAllowed`).
  - Tokens are HMAC `{v:2, memberId, exp}`, valid 30 days, and the member
    row is checked on every request, so a removed member is locked out
    immediately.
- **Sign-in API:**
  - `POST /api/auth/start {email}` always returns `{ok:true}`.
  - `POST /api/auth/verify {email, code}` returns `{ok, token}`, or 400
    "That code is wrong or has expired…", or 429 "Too many wrong codes…".
- **Languages:** Chinese (Mandarin) `zh` and Russian `ru`, either way
  round.
- **Limits:** up to 50 MB and 30 minutes per job (server-enforced).
- **Comment anchors:** UTF-16 offsets into `source_text` (side `source`) or
  `final_text ?? draft_text` (side `target`). `NSString` / `UITextView`
  ranges are UTF-16 too, so offsets map directly.
- **Mention token in bodies:** `@[Name](member:<uuid>)`. Render it as a
  name chip, never as HTML.
- **Polling:** the web polls comments every 5 s and the job every 4 s while
  visible. The app does the same while the screen is visible and the app
  is in the foreground.

## Approaches considered

1. **Native Swift + SwiftUI.** Chosen by Will. It gives:
   - true text selection with a custom "Comment" menu item, needed for
     anchored comments;
   - AVFoundation background audio and Now Playing;
   - a Share extension;
   - iPad layouts;
   - App Store acceptance.
   The cost is a second codebase.
2. **React Native / Expo.** It would share TypeScript with the web and
   give Android later. But anchored text selection needs native modules
   anyway, and audio and share extensions need plugins: two layers to
   debug. Rejected.
3. **Website in a WebView shell.** The least work, but it risks App Store
   rejection (guideline 4.2) and lacks the native features that justify an
   app. Rejected.

## The app

### Platform and project

- **Targets:** iOS 17.0+. iPhone first; iPad is a first-class layout.
  - Use SwiftUI with the Observation framework (`@Observable`) and
    `NavigationStack` / `NavigationSplitView`.
  - Use Swift 6 language mode (strict concurrency).
- **No third-party runtime dependencies.** Use URLSession, AVFoundation,
  MediaPlayer, Security (Keychain), UniformTypeIdentifiers and PhotosUI.
- **Repo layout:** lives in this repo under `ios/`, so API changes and app
  changes land together. Exclude `ios/` from Vercel builds
  (`.vercelignore`).
- **Project file:** generated from a checked-in spec. *Builder's call*:
  XcodeGen `project.yml`, a dev-only tool, so the `.xcodeproj` never
  merge-conflicts.
- **Two targets:** `DubStudio` (app) and `DubStudioShare` (Share
  extension), plus unit and UI test targets.
- **Bundle id:** `com.willcsw.dubstudio`, display name "Dub Studio".
  *Placeholder until a paid account exists.*

### Structure

- **`APIClient`** (an actor):
  - Base URL: production by default, overridable in Debug builds for a
    local server.
  - Adds the Bearer token, uses async/await and decodes JSON
    (snake_case → camelCase).
  - Maps any non-2xx response to an `APIError` carrying the server's
    `error` text, which is already written for people.
  - 401 → signs out and returns to sign-in with "Your session ended.
    Please sign in again."
  - Timeouts: 30 s for normal calls; uploads have their own.
  - Retries with backoff for idempotent GETs only.
- **`SessionStore`:**
  - Keeps the token in the Keychain
    (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, a shared access
    group for the extension).
  - Holds the current member from `GET /api/me`.
  - Renews the token when under 7 days remain (`POST /api/auth/refresh`,
    a new backend route).
- **Feature modules:** each screen has a view model (`@Observable`) that
  depends on a protocol of the API client, so tests use a fake.
- **Pure logic, ported from the web with the same test cases:**
  - line filters and counts (`transcript.ts`);
  - highlight ranges per line (`highlights.ts`);
  - mention parsing and serialising (`mentions.ts`);
  - model credit labels (`models.ts`).
- **Cache:** the last jobs list and each opened job (job + steps + lines +
  threads) are written as JSON to Caches. They are shown immediately on
  launch and offline, with an "Offline: showing saved copy" banner.
  Writes need a connection and say so.

### Screens

**1. Sign in**
- Email, then Send code, then a 6-digit code field.
  - `.textContentType(.oneTimeCode)` lets iOS offer the code from Mail.
  - The keyboard is numeric.
- Shows the server's errors as they are. "Use a different email" goes
  back.
- The sign-in email also contains a link that opens the website. On the
  phone, the code is the app path.

**2. Jobs list**
- One row per job: title; "Russian → Chinese"; duration; status chip
  (Running with step name / Paused / Done / Failed step); and who created
  it.
- Pull to refresh. Polls every 5 s while any job is running and the list
  is visible.
- Swipe to delete, with a destructive confirmation.
- A "New job" toolbar button.
- Empty state: an explanation and a "New job" button.
- iPad and wide screens: `NavigationSplitView`, with the list beside the
  job.

**3. New job** (a sheet)
- A segmented control: File | Link.
- **File:**
  - `fileImporter` (audio and movie types) or `PhotosPicker` for videos.
  - Check size (≤ 50 MB) and duration (≤ 30 min, via `AVURLAsset`) before
    upload, with the same messages as the web.
  - The title defaults to the file name.
- **Link:**
  - Paste field and Find (`POST /api/jobs/link/resolve`), then an episode
    picker (title, duration). YouTube gives one item with its title.
- **Languages:** From and To, with a swap button; they must differ. The
  list comes from `GET /api/config`.
- **Create:**
  - File: `POST /api/jobs` returns `{id, uploadUrl}`. PUT the file to
    `uploadUrl` with its content type, showing progress. Then
    `POST /api/jobs/:id/start`.
  - Link: `POST /api/jobs/link`.
  - Then open the job.
  - The upload uses a background `URLSession`, so locking the phone
    doesn't kill it. If the app is killed mid-upload, the job stays in
    "uploading", which the server already hides from lists. The app shows
    "Upload didn't finish" and offers to retry or discard.

**4. Share extension**
- Accepts a URL (YouTube, podcast, audio link) or an audio or video file.
- A compact sheet: detected item (title after resolve), From / To, Create.
- Uses the same `APIClient` (a shared Swift package or file membership)
  and the token from the shared Keychain group.
- After Create it shows "Job created. Open Dub Studio to follow it."
- **Constraints:**
  - Extensions have a memory limit (about 120 MB), so a file upload
    streams from disk and is never loaded into memory.
  - If the user isn't signed in, it says "Open Dub Studio and sign in
    first."

**5. Job page**
- **Header:** title; languages; duration; creator; source link (YouTube)
  if any; Delete in the "…" menu.
- **Steps:**
  - Five compact step pills with status and summary, e.g.
    "19 lines · by DeepSeek Flash".
  - A failed step shows its error text and a Retry button.
  - Each finished step has "Redo…" in a menu, with a confirmation that
    explains what is thrown away (same text as the web).
- **Player:**
  - One player bar with an Original / Dubbed toggle; play/pause,
    scrubber, ±15 s and speed.
  - Uses an `AVAudioSession` playback category, so audio continues in the
    background, with Now Playing info (title, language, artwork = app
    icon) and remote commands.
  - Audio URLs come from the audio route's new JSON form (see Backend
    additions). They are refreshed when they expire, which takes an hour.
- **Transcript document:**
  - **iPhone portrait:** each line is a card: gutter `#n`, start time,
    length; then the original (primary label colour, i.e. black in light
    mode), then the translation (purple `#6b21a8` in light mode; a lighter
    purple with AA contrast in dark mode); then badges (Flagged, AI-fixed,
    Edited, Runs Xs long, spoken at N×); review note; "First draft"
    disclosure.
  - **iPhone landscape and iPad (regular width):** two columns, original
    left and translation right, matching the web.
  - Tap a line's time to play that line's dubbed audio (`?line=idx`).
    Long-press offers: Play original from here / Play dub from here /
    Edit line / Comment on line.
  - Filters menu with counts. "No lines match this filter." when empty.
- **Edit line:**
  - A sheet with the current translation in a text editor, then
    "Save & re-voice" (`PATCH /api/jobs/:id/segments/:segId`).
  - A 409 shows "This line changed while you were editing. Reload and try
    again.", with a Reload button that keeps the typed text in a
    "Your version" box.
  - Polling never overwrites an open editor.
- **Downloads:** a "…" menu with Transcript (Original SRT / Translation
  SRT / TXT / JSON) and Dubbed MP3. Each downloads with the Bearer token to
  a temporary file and opens the share sheet.
- **Credit line** under the transcript: "Transcribed by … · Translated by
  … · AI review by …".

**6. Comments**
- **Text views:**
  - Each line's two texts are read-only, selectable `UITextView`s wrapped
    for SwiftUI.
  - The text is exactly the stored string: no trimming, so offsets stay
    true.
  - The edit menu adds **Comment**, via
    `textView(_:editMenuForTextIn:suggestedActions:)`.
- **Creating a thread:**
  - Comment opens the composer sheet with the quoted words.
  - Posting sends `{side, anchor:{startSeg, startOffset, endSeg,
    endOffset}, quote, body}`.
  - A 409 shows "The text changed, select again."
- **Highlights:**
  - Open threads get a highlight background in the attributed text; the
    focused thread a darker one.
  - Resolved threads aren't highlighted.
  - Lost anchors aren't highlighted and are listed as "text has changed".
- **Threads:**
  - Tapping a highlight, or the line's comment chip ("💬 2"), opens the
    thread sheet. On iPad it opens a side panel.
  - The thread shows: quote; comments with author, relative time,
    "edited"; reply box with an @ picker (members from `/api/members`;
    typing `@` filters names); Resolve/Reopen; "…" for Edit/Delete on your
    own comments; Copy link (the website URL `…/studio/jobs/<id>?comment=<thread>`).
  - Opening a thread marks it read.
- **Comments list:** a toolbar button with an unread count. It lists all
  threads, with Open/Resolved filter, newest activity first, and unread
  dots. Selecting one scrolls to its line and opens it.
- **Accessibility:** a VoiceOver custom action "Comment on line" covers
  users who can't drag-select. It comments on the whole line text.
- **Polling:** `GET /api/jobs/:id/comments` every 5 s while visible.

**7. Settings**
- Name and email.
- Sign out: clears the Keychain and cache.
- **Delete account:** explains what happens, asks for confirmation by
  typing DELETE, then calls `DELETE /api/me` and signs out.
- Privacy policy and Support (open the website pages).
- Version and build.
- A "Notifications" row that says "Coming soon", a placeholder for push.

### Look and feel

- Native iOS: system fonts, materials and SF Symbols. Brand accent is
  indigo (as the web); purple is reserved for translation text.
- The transcript reads like a document: generous line spacing and
  readable widths on iPad.
- Haptics on posting a comment and on errors. Animations respect Reduce
  Motion.

### Privacy, security and App Store readiness

- **`PrivacyInfo.xcprivacy`:**
  - no tracking;
  - data types: email address, user content (audio, comments), linked to
    the user, used for app functionality only;
  - required-reason APIs declared (UserDefaults CA92.1, file timestamp if
    used).
- **Network and logs:** ATS on (HTTPS only). Tokens never logged. Debug
  logging uses `Logger` with privacy redaction.
- **Account deletion in the app:** App Store guideline 5.1.1(v).
- **Privacy policy URL** (new website page) and a support URL. Both are
  needed for App Store submission.
- **Icon:** an app icon set and launch screen are part of the build. A
  simple mark is fine; *builder's call*.

## Backend additions

These are small and additive, and the website is unaffected. Each is
built test-first in the existing Node test setup.

1. **Audio link as JSON:** `GET /api/jobs/:id/audio?…&format=json` returns
   `{url, expiresAt}` instead of a 302. AVPlayer can't send the Bearer
   header on the first request of a redirect.
2. **`GET /api/config`** (signed in): `{languages:[{code,label}],
   maxUploadMb, maxDurationMin, minAppVersion}`.
   - `minAppVersion` lets old builds show "Please update" (public best
     practice).
3. **`POST /api/auth/refresh`:** with a valid v2 token, returns a fresh
   30-day token. It uses the same member check, so removed members can't
   refresh.
4. **`DELETE /api/me`:** deletes the caller's account. **Will decided:
   erase the person, keep the conversation.**
   - Their Supabase Auth user is deleted, so the email can no longer sign
     in.
   - Their member row is anonymised:
     - `name` becomes "Former member";
     - `email` becomes `deleted-<id>@invalid`;
     - `removed_at` and a new `deleted_at` are set.
   - Comments and jobs stay, and show "Former member" on the website and
     in the app. This happens naturally, because names come from the
     member row.
   - `created_by` (the job's display name) is also set to
     "Former member" on their jobs.
   - **Re-invite:** inviting the same email later creates a fresh member
     (new id, new Auth user). `inviteMember` must not reuse a deleted
     row.
   - **Fixed along the way:** today, re-inviting a removed member reuses
     the old id. If that member's Auth user is gone, sign-in fails because
     the Auth id no longer matches the member id. Re-invite must make sure
     the Auth user exists with that id, or create a fresh member.
   - Members removed by an admin from the Members page keep their name,
     as today.
   - The last remaining admin can't delete themselves: 409 with a clear
     message.
5. **Website pages:** `/privacy` and `/support` (static).
6. **Jobs list step info** (*my call*; additive, and the website ignores
   it): each row in `GET /api/jobs` gains `current_step` (first step not
   done) and `failed_step` (the step whose status is `failed`, or null).
   The app uses them for "Running · Translate" and "Failed · Voice" chips.

## Test environment

**Will decided:** automated tests never touch the live database, live
email or paid services.
- **A separate local Supabase database** (Docker, via the Supabase CLI).
  Changed after review: the free plan's 2-project limit counts across all
  organisations, and a local stack also catches sign-in emails.
  - The same migrations are applied (0001–0006 plus new ones), plus the
    grants and the auth settings needed for sign-in.
  - It is seeded with a test admin and a test member, and a finished
    sample job built from fixture lines and audio.
  - Settings live in `.env.test.local` (gitignored); `npm run dev:test`
    starts the local server with them.
- **`DUB_TEST_MODE=1`** (only honoured when not on Vercel production)
  makes the server:
  - use fake providers for ElevenLabs, the language models and Apify,
    which return fixture results instantly;
  - log notification emails instead of sending them;
  - run job chunks in-process instead of sending to Vercel Queues.
    Otherwise a local server would send messages to the production queue.
- **Token for UI tests:** a dev script mints a token for the test member
  against the test project. The UI tests pass it to Debug builds by
  launch argument (compiled out of Release).

## Testing

- **Pure logic and view models:** unit tests with Swift Testing.
  - The filters, highlights, mentions and credits tests reuse the web's
    test cases, so both platforms agree.
  - View models are tested against a fake API client: sign-in errors,
    401 sign-out, 409 conflicts, offline cache.
- **UI tests (XCUITest) on the simulator**, against the local server in
  test mode (see Test environment):
  - sign in with a test code path (see Risks);
  - create a link job;
  - open a job;
  - select words, then comment;
  - reply;
  - resolve;
  - edit a line;
  - Dynamic Type at the largest accessibility size;
  - dark mode screenshots.
- **Manual checks on Will's iPhone:**
  - Share from the YouTube app;
  - background audio with the lock screen;
  - VoiceOver pass.
- **Backend additions:** Node tests first, then the live check after
  deploy, as for earlier features.

## Risks and open technical checks (first task of the plan)

1. **Keychain sharing and App Groups on a free Personal Team.** Verify
   both with a 30-minute spike before building on them. The v1 Share
   extension scope then follows *my call*:
   - **Keychain and App Group both work:** share links and files. File
     uploads run in a background session in the shared container.
   - **Keychain only:** share links only. Files show "Open Dub Studio to
     upload files".
   - **Neither:** no Share extension in v1. Paste-a-link in the app covers
     the need.
2. **The Supabase free tier allows 2 active projects per organisation.**
   If the account already has 2 (`token-dock-dev` may count), the test
   project needs another organisation or pausing an unused project. Check
   this first.
3. **Large transcripts.** About 1,000 lines with two `UITextView`s each.
   Use a lazy list, and measure scrolling with the longest job.
4. **7-day re-signing.** The app stops launching until re-installed from
   Xcode. This is documented in the README for Will.

## Later (designed for, not built)

- **Push notifications** when the paid program exists: a
  `dub_devices(member_id, apns_token, …)` table; the notify queue sends
  APNs alongside email; and a Settings toggle.
- **Universal links** for comment emails and TestFlight / App Store
  distribution.

## Left to the builder

- Exact visual styling within the rules above, icon artwork, file and
  type names.
- XcodeGen vs a hand-maintained project.
- How shared code reaches the extension: a local Swift package or target
  membership.
