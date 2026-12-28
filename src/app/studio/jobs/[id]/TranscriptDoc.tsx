"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { languages, type LanguageCode } from "@/config/languages";
import { btn, formatTime } from "@/components/ui";
import type { Anchor } from "@/lib/anchors";
import { MAX_QUESTION_CHARS, MAX_QUOTE_CHARS } from "@/lib/ask-ai-shared";
import type { CommentDTO, ThreadDTO } from "@/lib/comments";
import { pieces, rangesBySegment, type Range } from "@/lib/highlights";
import { layoutThreads } from "@/lib/margin";
import type { SegmentRow } from "@/lib/pipeline/types";
import { displayedTarget, filterLines, isLong, lineCounts, type LineFilter } from "@/lib/transcript";
import { CommentsPanel } from "./comments/CommentsPanel";
import { Composer } from "./comments/Composer";
import { readSelection, type SelectionDraft, type Side } from "./comments/selection";
import { ThreadCard, type ThreadActions } from "./comments/ThreadCard";
import { send, useComments } from "./comments/useComments";

const num = (v: unknown) => Number(v ?? 0);
const DRAFT = "draft";
const WIDE = "(min-width: 1000px)";

function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

/** One line's text in one column, with comment highlights inside. */
function TextSpan(props: {
  seg: string;
  side: Side;
  text: string;
  ranges: Range[];
  focusedId: string | null;
  onPick(threadId: string): void;
}) {
  return (
    <span data-seg={props.seg} data-side={props.side} className="whitespace-pre-wrap">
      {pieces(props.text, props.ranges).map((p, i) => {
        if (!p.threads.length) return p.text;
        const focused = props.focusedId !== null && p.threads.includes(props.focusedId);
        const draft = p.threads.includes(DRAFT);
        return (
          <mark
            key={i}
            data-threads={p.threads.join(" ")}
            onClick={(e) => {
              e.stopPropagation();
              props.onPick(p.threads.find((t) => t !== DRAFT) ?? DRAFT);
            }}
            className={`cursor-pointer rounded-sm text-inherit ${draft ? "bg-indigo-100" : focused ? "bg-yellow-300" : "bg-yellow-100 hover:bg-yellow-200"}`}
          >
            {p.text}
          </mark>
        );
      })}
    </span>
  );
}

/**
 * The transcript as a document: original (black) and translation (purple)
 * side by side, with Google-Docs-style comments: select text in either column
 * to comment; threads sit in the right margin beside their highlights (a
 * bottom sheet on narrow screens).
 *
 * Each line's text sits in a span tagged data-seg / data-side whose text is
 * exactly the stored string (highlights are <mark>s inside it), so selections
 * map to precise character offsets.
 */
export function TranscriptDoc(props: {
  jobId: string;
  sourceLang: LanguageCode;
  targetLang: LanguageCode;
  segments: SegmentRow[];
  focusThreadId: string | null;
  onSaveLine(segId: string, text: string): Promise<boolean>;
}) {
  const { jobId, sourceLang, targetLang, segments } = props;
  const wide = useWide();
  const [filter, setFilter] = useState<LineFilter>("all");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(props.focusThreadId);
  const [draft, setDraft] = useState<{ side: Side; anchor: Anchor; quote: string; kind: "comment" | "ai" } | null>(null);
  const [sel, setSel] = useState<(SelectionDraft & { top: number; left: number }) | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [toast, setToast] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const scrollToThread = useCallback((id: string) => {
    requestAnimationFrame(() => {
      document.querySelector(`mark[data-threads~="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, []);

  const { threads, me, members, refresh, patch } = useComments(jobId, (loaded) => {
    const t = props.focusThreadId ? loaded.find((x) => x.id === props.focusThreadId) : undefined;
    if (!t) return;
    if (t.status === "resolved" || !t.anchor) setPanelOpen(true);
    else scrollToThread(t.id);
  });

  const flash = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  }, []);

  const all = threads ?? [];
  const counts = lineCounts(segments);
  const shown = filterLines(segments, filter);
  const src = languages[sourceLang];
  const tgt = languages[targetLang];
  const order = segments.map((s) => s.id);
  const canComment = !!me?.memberId;

  // Highlights: open, anchored threads plus the comment being written.
  const highlightable = [
    ...all.filter((t) => t.status === "open" && t.anchor).map((t) => ({ id: t.id, side: t.side, anchor: t.anchor })),
    ...(draft ? [{ id: DRAFT, side: draft.side, anchor: draft.anchor }] : []),
  ];
  const srcRanges = rangesBySegment(highlightable, "source", order, new Map(segments.map((s) => [s.id, s.source_text.length])));
  const tgtRanges = rangesBySegment(highlightable, "target", order, new Map(segments.map((s) => [s.id, (displayedTarget(s) ?? "").length])));
  const shownIds = new Set(shown.map((s) => s.id));
  const marginThreads = all.filter((t) => t.status === "open" && t.anchor && shownIds.has(t.anchor.startSeg));
  const threadsByLine = new Map<string, ThreadDTO[]>();
  for (const t of marginThreads) threadsByLine.set(t.anchor!.startSeg, [...(threadsByLine.get(t.anchor!.startSeg) ?? []), t]);
  const unread = all.filter((t) => t.unread && t.status === "open").length;
  const focused = all.find((t) => t.id === focusedId) ?? null;

  /* ---------------- comment actions ---------------- */

  function focus(t: ThreadDTO | string | null) {
    const thread = typeof t === "string" ? all.find((x) => x.id === t) : t;
    const id = typeof t === "string" ? t : (t?.id ?? null);
    setFocusedId(id);
    if (thread?.unread) {
      patch(thread.id, { unread: false });
      void send(`/api/comments/threads/${thread.id}/read`, "POST");
    }
  }

  function startDraft(s: SelectionDraft, kind: "comment" | "ai" = "comment") {
    if (!canComment) return flash(kind === "ai" ? "Sign in with your email to ask AI." : "Sign in with your email to comment.");
    if (kind === "ai" && s.quote.length > MAX_QUOTE_CHARS) return flash(`Select up to ${MAX_QUOTE_CHARS} characters to ask about.`);
    setDraft({ side: s.side, anchor: s.anchor, quote: s.quote, kind });
    setSel(null);
    setFocusedId(DRAFT);
    window.getSelection()?.removeAllRanges();
  }

  async function submitDraft(body: string) {
    if (!draft) return false;
    const { kind, ...where } = draft;
    const r =
      kind === "ai"
        ? await send(`/api/jobs/${jobId}/ask`, "POST", { ...where, question: body })
        : await send(`/api/jobs/${jobId}/comments`, "POST", { ...where, body });
    if (!r.ok) {
      flash(r.body.error ?? (kind === "ai" ? "Could not ask AI." : "Could not save the comment."));
      if (r.body.error?.includes("select again")) setDraft(null);
      return false;
    }
    setDraft(null);
    await refresh();
    setFocusedId(r.body.id);
    return true;
  }

  // One draft box for both Comment and Ask AI; the key resets it when switching.
  const draftComposer = () =>
    draft && (
      <Composer
        key={draft.kind}
        members={members}
        initial={draft.kind === "ai" ? "Explain this and check the translation" : undefined}
        placeholder={draft.kind === "ai" ? "Ask about this text…" : "Comment or add others with @"}
        submitLabel={draft.kind === "ai" ? "Ask AI" : "Comment"}
        maxLength={draft.kind === "ai" ? MAX_QUESTION_CHARS : undefined}
        autoFocus
        onSubmit={submitDraft}
        onCancel={() => (setDraft(null), setFocusedId(null))}
      />
    );

  const actions: ThreadActions = {
    async askAi(threadId, question) {
      const r = await send(`/api/comments/threads/${threadId}/ask`, "POST", question ? { question } : { retry: true });
      if (!r.ok) flash(r.body.error ?? "Could not ask AI.");
      await refresh();
      return r.ok;
    },
    async reply(threadId, body) {
      const r = await send(`/api/comments/threads/${threadId}/replies`, "POST", { body });
      if (!r.ok) flash(r.body.error ?? "Could not reply.");
      await refresh();
      return r.ok;
    },
    async setStatus(threadId, status) {
      const r = await send(`/api/comments/threads/${threadId}`, "PATCH", { status });
      if (!r.ok) flash(r.body.error ?? "Could not update.");
      if (status === "resolved" && focusedId === threadId) setFocusedId(null);
      await refresh();
    },
    async edit(commentId, body) {
      const r = await send(`/api/comments/${commentId}`, "PATCH", { body });
      if (!r.ok) flash(r.body.error ?? "Could not save.");
      await refresh();
      return r.ok;
    },
    async remove(c: CommentDTO, isFirst: boolean) {
      if (!confirm(isFirst ? "Delete this comment thread?" : "Delete this comment?")) return;
      const r = await send(`/api/comments/${c.id}`, "DELETE");
      if (!r.ok) flash(r.body.error ?? "Could not delete.");
      await refresh();
    },
    copyLink(threadId) {
      const url = `${window.location.origin}/studio/jobs/${jobId}?comment=${threadId}`;
      navigator.clipboard?.writeText(url).then(
        () => flash("Link copied"),
        () => flash(url),
      );
    },
  };

  /* ---------------- selection → "Comment" button ---------------- */

  function onSelectionEnd() {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const s = readSelection(wrap);
    if (!s) return setSel(null);
    const box = wrap.getBoundingClientRect();
    setSel({
      ...s,
      top: s.rect.bottom - box.top + 6,
      left: Math.min(Math.max(s.rect.left - box.left, 0), box.width - 260),
    });
  }

  const startDraftRef = useRef(startDraft);
  const onSelectionEndRef = useRef(onSelectionEnd);
  useEffect(() => {
    startDraftRef.current = startDraft;
    onSelectionEndRef.current = onSelectionEnd;
  });
  useEffect(() => {
    // Ctrl/Cmd + Alt + M: comment on the current selection (Google Docs shortcut).
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === "KeyM" && wrapRef.current) {
        const s = readSelection(wrapRef.current);
        if (s) {
          e.preventDefault();
          startDraftRef.current(s);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    // Phones: dragging selection handles only fires selectionchange.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onSelChange = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onSelectionEndRef.current(), 250);
    };
    document.addEventListener("selectionchange", onSelChange);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("selectionchange", onSelChange);
      clearTimeout(timer);
    };
  }, []);

  /* ---------------- margin layout (wide screens) ---------------- */

  const position = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap || !wide) return;
    // Read every position first, then write, so the browser lays out once.
    const base = wrap.getBoundingClientRect().top;
    const marks = new Map<string, HTMLElement>();
    wrap.querySelectorAll<HTMLElement>("mark[data-threads]").forEach((m) => {
      for (const id of m.dataset.threads!.split(" ")) if (!marks.has(id)) marks.set(id, m);
    });
    const cards = [...wrap.querySelectorAll<HTMLElement>("[data-card-for]")];
    const measured = cards.map((el) => {
      const mark = marks.get(el.dataset.cardFor!);
      return { el, id: el.dataset.cardFor!, top: mark ? mark.getBoundingClientRect().top - base : null, height: el.offsetHeight };
    });
    const placed = measured.filter((m) => m.top !== null) as { el: HTMLElement; id: string; top: number; height: number }[];
    const tops = layoutThreads(placed, 8, focusedId);
    for (const m of measured) {
      m.el.style.visibility = m.top === null ? "hidden" : "visible";
      if (m.top !== null) m.el.style.transform = `translateY(${tops[m.id]}px)`;
    }
  }, [wide, focusedId]);

  const positionRef = useRef(position);
  const observer = useRef<ResizeObserver | null>(null);
  useLayoutEffect(() => {
    positionRef.current = position;
    position();
    // observe() is idempotent: picks up the document (if it appeared later) and new cards.
    if (wrapRef.current) observer.current?.observe(wrapRef.current);
    wrapRef.current?.querySelectorAll("[data-card-for]").forEach((c) => observer.current?.observe(c));
  }, [position, threads, segments, filter, draft, editing]);
  useEffect(() => {
    // One observer for the page: cards growing (typing a reply) or the window resizing re-flow the margin.
    const ro = new ResizeObserver(() => positionRef.current());
    observer.current = ro;
    if (wrapRef.current) {
      ro.observe(wrapRef.current);
      wrapRef.current.querySelectorAll("[data-card-for]").forEach((c) => ro.observe(c));
    }
    return () => ro.disconnect();
  }, []);

  /* ---------------- lines ---------------- */

  function play(idx: number) {
    if (!audio.current) audio.current = new Audio();
    const a = audio.current;
    if (playing === idx) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = `/api/jobs/${jobId}/audio?line=${idx}`;
    a.onended = () => setPlaying(null);
    a.play().then(() => setPlaying(idx)).catch(() => setPlaying(null));
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    const ok = await props.onSaveLine(editing.id, editing.text);
    setSaving(false);
    if (ok) {
      setEditing(null);
      void refresh(); // highlights on the line may have moved
    }
  }

  const filters: [LineFilter, string][] = [
    ["all", `All (${segments.length})`],
    ["flagged", `Flagged (${counts.flagged})`],
    ["fixed", `AI-fixed (${counts.fixed})`],
    ["long", `Too long (${counts.long})`],
    ["edited", `Edited (${counts.edited})`],
  ];
  const grid = "min-[1000px]:grid-cols-[56px_minmax(0,1fr)_minmax(0,1fr)]";
  const showSheet = !wide && (focused !== null || focusedId === DRAFT);

  return (
    <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="font-semibold">Transcript</h2>
        <div className="flex flex-wrap items-center gap-1 text-sm">
          {filters.map(([f, label]) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 ${filter === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {label}
            </button>
          ))}
          <button onClick={() => setPanelOpen(true)} className="ml-2 flex items-center gap-1.5 rounded-full px-3 py-1 text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
            💬 Comments ({all.filter((t) => t.status === "open").length})
            {unread > 0 && <span className="rounded-full bg-indigo-600 px-1.5 text-xs text-white">{unread} new</span>}
          </button>
        </div>
      </div>
      {me && !me.memberId && (
        <p className="border-b border-amber-100 bg-amber-50 px-5 py-2 text-sm text-amber-800">
          You signed in with the passcode. <a href="/login" className="underline">Sign in with your email</a> to comment.
        </p>
      )}

      {segments.length === 0 ? (
        <p className="px-5 py-10 text-center text-slate-500">The transcript appears here after the first step.</p>
      ) : (
        <div
          ref={wrapRef}
          className="relative px-3 pb-6 sm:px-6 min-[1000px]:pr-[316px]!"
          onMouseUp={onSelectionEnd}
          onKeyUp={onSelectionEnd}
          onTouchEnd={() => setTimeout(onSelectionEnd, 0)}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("mark,[data-card-for],button,textarea") && focusedId !== DRAFT) setFocusedId(null);
          }}
        >
          <div className={`sticky top-0 z-10 hidden ${grid} gap-6 border-b border-slate-100 bg-white/95 py-3 text-xs font-semibold tracking-wide text-slate-500 uppercase backdrop-blur min-[1000px]:grid`}>
            <span />
            <span>Original · {src.label}</span>
            <span className="text-purple-800">Translation · {tgt.label}</span>
          </div>

          {shown.length === 0 && <p className="py-10 text-center text-slate-500">No lines match this filter.</p>}

          <ol>
            {shown.map((s) => {
              const target = displayedTarget(s);
              const isEditing = editing?.id === s.id;
              const lineThreads = threadsByLine.get(s.id) ?? [];
              return (
                <li key={s.id} className={`group grid gap-x-6 gap-y-2 border-b border-slate-100 py-4 last:border-0 ${grid}`}>
                  <div className="flex gap-3 font-mono text-xs text-slate-400 min-[1000px]:block min-[1000px]:pt-1">
                    <span>#{s.idx + 1}</span>
                    <span className="min-[1000px]:block">{formatTime(s.start_s)}</span>
                    <span className="min-[1000px]:block">{(num(s.end_s) - num(s.start_s)).toFixed(1)}s</span>
                  </div>

                  <p lang={sourceLang} className="text-[15px] leading-7 text-slate-900">
                    <TextSpan seg={s.id} side="source" text={s.source_text} ranges={srcRanges.get(s.id) ?? []} focusedId={focusedId} onPick={(id) => focus(id)} />
                  </p>

                  <div lang={targetLang} className="min-w-0">
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          value={editing.text}
                          onChange={(e) => setEditing({ id: s.id, text: e.target.value })}
                          rows={3}
                          autoFocus
                          className="w-full rounded-lg p-2 text-[15px] leading-7 text-purple-800 ring-1 ring-slate-300 focus:ring-2 focus:ring-purple-600 focus:outline-none"
                        />
                        <div className="flex gap-2">
                          <button className={btn.primary} disabled={saving} onClick={save}>{saving ? "Saving…" : "Save & re-voice"}</button>
                          <button className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : target === null ? (
                      <p className="text-[15px] leading-7 text-slate-400">Not translated yet</p>
                    ) : (
                      <p className="text-[15px] leading-7 text-purple-800">
                        <TextSpan seg={s.id} side="target" text={target} ranges={tgtRanges.get(s.id) ?? []} focusedId={focusedId} onPick={(id) => focus(id)} />
                      </p>
                    )}

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      {s.review_status === "flagged" && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Flagged</span>}
                      {s.review_status === "fixed" && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800">AI-fixed</span>}
                      {s.human_edited && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-800">Edited</span>}
                      {isLong(s) && (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-red-800">
                          Runs {(num(s.tts_duration_s) - (num(s.end_s) - num(s.start_s))).toFixed(1)}s long
                        </span>
                      )}
                      {s.tts_speed && num(s.tts_speed) > 1 && <span className="text-slate-500">spoken at {num(s.tts_speed)}×</span>}
                      {!wide && lineThreads.length > 0 && (
                        <button className="rounded bg-yellow-100 px-1.5 py-0.5 text-yellow-900" onClick={() => focus(lineThreads[0])}>
                          💬 {lineThreads.length}
                        </button>
                      )}
                      {!isEditing && (
                        <span className="ml-auto flex gap-1 transition-opacity min-[1000px]:opacity-0 min-[1000px]:group-focus-within:opacity-100 min-[1000px]:group-hover:opacity-100">
                          {s.tts_status === "done" && (
                            <button className="rounded px-2 py-0.5 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" onClick={() => play(s.idx)}>
                              {playing === s.idx ? "■ Stop" : "▶ Play"}
                            </button>
                          )}
                          {target !== null && (
                            <button className="rounded px-2 py-0.5 text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" onClick={() => setEditing({ id: s.id, text: target })}>
                              ✎ Edit
                            </button>
                          )}
                        </span>
                      )}
                    </div>
                    {s.review_note && <p className="mt-1 text-xs text-slate-500">{s.review_note}</p>}
                    {s.review_status === "fixed" && s.draft_text && s.draft_text !== s.final_text && (
                      <details className="mt-1 text-xs text-slate-500">
                        <summary className="cursor-pointer">First draft</summary>
                        <p className="mt-1">{s.draft_text}</p>
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>

          {/* Floating "Comment" and "Ask AI" buttons for the current selection */}
          {sel && (
            <div style={{ top: sel.top, left: sel.left }} className="absolute z-20 flex gap-2">
              {(["comment", "ai"] as const).map((kind) => (
                <button
                  key={kind}
                  className={
                    kind === "comment"
                      ? "rounded-full bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white shadow-lg hover:bg-indigo-700"
                      : "rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 shadow-lg ring-1 ring-indigo-300 hover:bg-indigo-50"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Re-read: on phones, dragging the selection handles fires no mouseup/touchend.
                    startDraft((wrapRef.current && readSelection(wrapRef.current)) || sel, kind);
                  }}
                >
                  {kind === "comment" ? "💬 Comment" : "✨ Ask AI"}
                </button>
              ))}
            </div>
          )}

          {/* Margin (wide screens) */}
          {wide && (
            <div className="absolute top-0 right-0 bottom-0 w-[296px] pr-4">
              {draft && (
                <div data-card-for={DRAFT} className="absolute right-4 left-0 z-10" style={{ visibility: "hidden" }}>
                  <div className="rounded-xl bg-white p-3 shadow-lg ring-2 ring-indigo-400">
                    <p className="mb-2 text-sm font-semibold">{me?.name}</p>
                    {draftComposer()}
                  </div>
                </div>
              )}
              {marginThreads.map((t) => (
                <div key={t.id} data-card-for={t.id} className={`absolute right-4 left-0 transition-transform duration-150 ${focusedId === t.id ? "z-10" : ""}`} style={{ visibility: "hidden" }}>
                  <ThreadCard thread={t} me={me} members={members} focused={focusedId === t.id} onFocus={() => focus(t)} actions={actions} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom sheet (narrow screens) */}
      {showSheet && (
        <div className="fixed inset-x-0 bottom-0 z-30 max-h-[65vh] overflow-y-auto rounded-t-2xl bg-slate-50 p-3 shadow-2xl ring-1 ring-slate-200">
          <div className="mb-2 flex justify-end">
            <button className="rounded px-2 py-1 text-slate-500 hover:bg-slate-200" onClick={() => (setFocusedId(null), setDraft(null))} aria-label="Close">✕</button>
          </div>
          {focusedId === DRAFT && draft ? (
            <div className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
              <p className="mb-2 line-clamp-2 border-l-2 border-yellow-400 pl-2 text-xs text-slate-500">{draft.quote}</p>
              {draftComposer()}
            </div>
          ) : (
            focused && <ThreadCard key={focused.id} thread={focused} me={me} members={members} focused onFocus={() => {}} actions={actions} showQuote />
          )}
        </div>
      )}

      {panelOpen && (
        <CommentsPanel
          threads={all}
          me={me}
          members={members}
          focusedId={focusedId}
          onClose={() => setPanelOpen(false)}
          actions={actions}
          onFocus={(t) => {
            focus(t);
            if (t.status === "open" && t.anchor) {
              if (!wide) setPanelOpen(false);
              setFilter("all");
              scrollToThread(t.id);
            }
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>
      )}
    </section>
  );
}
