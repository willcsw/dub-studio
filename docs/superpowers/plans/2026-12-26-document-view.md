# Document View (Stage 2 of doc comments) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the job page's line list with a Google-Docs-like document: original (black) and checked translation (purple) side by side, keeping every existing per-line feature, and structured so Stage 3 can anchor comments to exact text.

**Architecture:** Pure line logic (filters, counts, displayed text) moves to `src/lib/transcript.ts` with tests. The document UI moves to `src/app/studio/jobs/[id]/TranscriptDoc.tsx`; each line's two texts render in spans that contain *only* the stored string, tagged `data-seg` and `data-side`, with timestamps, badges and controls outside them. Wide screens: 3 columns (gutter · original · translation) on a white "page"; < 1000px: original above translation.

**Tech Stack:** Next.js 16.5 App Router (client component), Tailwind 4, node:test via tsx, playwright-core with the system Chrome for a local screenshot check.

**Spec:** `docs/superpowers/specs/2026-12-26-doc-comments-design.md` ("Document view").

## Global Constraints
- Original text colour: near-black (`text-slate-900`). Translation: purple `#6b21a8` (`text-purple-800`).
- Displayed translation = `final_text ?? draft_text`; null → "Not translated yet" (grey, *outside* the data span).
- The 5 filters stay: all / flagged / AI-fixed / too long / edited, with counts.
- Kept per line: play/stop voiced line, edit → "Save & re-voice", badges (Flagged, AI-fixed, Edited, Runs Xs long, spoken at N×), review note, "First draft" disclosure.
- Selectable text spans: `<span data-seg={id} data-side="source|target">{exact stored text}</span>`, nothing else inside, `whitespace-pre-wrap`.
- No comment UI yet (Stage 3), but leave the right side of the page free to add a margin column (page container `max-w-6xl`; doc grid can later gain a 4th column).

## Review Focus
1. Job still transcribing/translating (no segments, or `draft_text` null) → page renders without errors, shows placeholder text (Task 1 test "displayed target falls back").
2. Very long lines and Chinese text with no spaces → wraps inside its column, no horizontal scroll (Task 2 screenshot at 390px and 1280px).
3. Filter showing zero lines → "No lines match this filter." instead of an empty box (Task 2).
4. Editing a line then the 4-second refresh arriving → textarea keeps the typed text (editing state is local and keyed by segment id; refresh doesn't reset it) (Task 2 manual check).
5. A segment whose stored text has leading/trailing spaces → span shows exactly the stored string (Task 2: no `.trim()` in rendering).

---

### Task 1: Line logic

**Files:** Create `src/lib/transcript.ts`, `src/lib/transcript.test.ts`; modify the job page to use it.

**Interfaces — Produces:**
- `type LineFilter = "all" | "flagged" | "fixed" | "long" | "edited"`
- `isLong(s: SegmentRow): boolean` (moved, unchanged rule: voiced and `tts_duration_s > end_s - start_s + 0.3`)
- `displayedTarget(s: SegmentRow): string | null` = `final_text ?? draft_text`
- `filterLines(segs: SegmentRow[], f: LineFilter): SegmentRow[]`
- `lineCounts(segs: SegmentRow[]): Record<Exclude<LineFilter, "all">, number>`

- [ ] Step 1: failing tests — `displayedTarget` prefers final, falls back to draft, null when neither ("displayed target falls back"); `isLong` true for 3.5 s voiced in a 3.0 s slot, false at 3.2 s and when not voiced; `filterLines` for each filter; `lineCounts` totals.
- [ ] Step 2: `npm test` → FAIL. Step 3: implement. Step 4: `npm test` → PASS. Step 5: commit.

### Task 2: TranscriptDoc component

**Files:** Create `src/app/studio/jobs/[id]/TranscriptDoc.tsx`; modify `src/app/studio/jobs/[id]/page.tsx` (lines section replaced by `<TranscriptDoc … />`; editing/playing/filter state moves into the component).

**Interfaces:**
- Consumes: Task 1 functions.
- Produces: `TranscriptDoc(props: { jobId: string; sourceLang: LanguageCode; targetLang: LanguageCode; segments: SegmentRow[]; onSaveLine(segId: string, text: string): Promise<boolean> })`.

- [ ] Step 1: Implement. Layout per line (wide): gutter (`#n`, start time, duration; small mono grey) · original span · translation span with badges/note/draft below and play/edit as small buttons revealed on row hover/focus (always visible on touch/narrow). Column headers "Original · {source label}" and "Translation · {target label}" sticky at the top of the document. Empty-filter message.
- [ ] Step 2: `npx tsc --noEmit && npm run lint && npm test && npm run build` → pass.
- [ ] Step 3: Local visual check: `next dev`, sign a token for Will with `createToken` and set it as the session cookie in playwright-core (system Chrome), open the 娃哈哈 job at 1280×900 and 390×844, screenshot both; confirm two columns / stacked, purple translation, no horizontal scroll (`document.documentElement.scrollWidth <= innerWidth`), spans carry `data-seg`/`data-side` and their `textContent` equals the stored text for 3 sampled lines.
- [ ] Step 4: Commit.

### Task 3: Ship
- [ ] Merge to `main` (Will pushes if the push is blocked), wait for Ready, load the live job page once with the same playwright check against production.
