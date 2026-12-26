"use client";

import { useRef, useState } from "react";
import { languages, type LanguageCode } from "@/config/languages";
import { btn, formatTime } from "@/components/ui";
import type { SegmentRow } from "@/lib/pipeline/types";
import { displayedTarget, filterLines, isLong, lineCounts, type LineFilter } from "@/lib/transcript";

const num = (v: unknown) => Number(v ?? 0);

/**
 * The transcript as a document: original (black) and translation (purple)
 * side by side. Each text sits alone in a span tagged data-seg / data-side,
 * holding exactly the stored string, so comments can anchor to precise
 * character ranges. Everything else (times, badges, buttons) is outside those
 * spans.
 */
export function TranscriptDoc(props: {
  jobId: string;
  sourceLang: LanguageCode;
  targetLang: LanguageCode;
  segments: SegmentRow[];
  onSaveLine(segId: string, text: string): Promise<boolean>;
}) {
  const { jobId, sourceLang, targetLang, segments } = props;
  const [filter, setFilter] = useState<LineFilter>("all");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  const counts = lineCounts(segments);
  const shown = filterLines(segments, filter);
  const src = languages[sourceLang];
  const tgt = languages[targetLang];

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
    if (ok) setEditing(null);
  }

  const filters: [LineFilter, string][] = [
    ["all", `All (${segments.length})`],
    ["flagged", `Flagged (${counts.flagged})`],
    ["fixed", `AI-fixed (${counts.fixed})`],
    ["long", `Too long (${counts.long})`],
    ["edited", `Edited (${counts.edited})`],
  ];

  return (
    <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
        <h2 className="font-semibold">Transcript</h2>
        <div className="flex flex-wrap gap-1 text-sm">
          {filters.map(([f, label]) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`rounded-full px-3 py-1 ${filter === f ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {segments.length === 0 ? (
        <p className="px-5 py-10 text-center text-slate-500">The transcript appears here after the first step.</p>
      ) : (
        <div className="px-3 pb-6 sm:px-6">
          {/* Column headings (wide screens) */}
          <div className="sticky top-0 z-10 hidden grid-cols-[64px_minmax(0,1fr)_minmax(0,1fr)] gap-6 border-b border-slate-100 bg-white/95 py-3 text-xs font-semibold tracking-wide text-slate-500 uppercase backdrop-blur min-[1000px]:grid">
            <span />
            <span>Original · {src.label}</span>
            <span className="text-purple-800">Translation · {tgt.label}</span>
          </div>

          {shown.length === 0 && <p className="py-10 text-center text-slate-500">No lines match this filter.</p>}

          <ol>
            {shown.map((s) => {
              const target = displayedTarget(s);
              const isEditing = editing?.id === s.id;
              return (
                <li
                  key={s.id}
                  className="group grid gap-x-6 gap-y-2 border-b border-slate-100 py-4 last:border-0 min-[1000px]:grid-cols-[64px_minmax(0,1fr)_minmax(0,1fr)]"
                >
                  {/* Gutter */}
                  <div className="flex gap-3 font-mono text-xs text-slate-400 min-[1000px]:block min-[1000px]:pt-1">
                    <span>#{s.idx + 1}</span>
                    <span className="min-[1000px]:block">{formatTime(s.start_s)}</span>
                    <span className="min-[1000px]:block">{(num(s.end_s) - num(s.start_s)).toFixed(1)}s</span>
                  </div>

                  {/* Original */}
                  <p lang={sourceLang} className="text-[15px] leading-7 text-slate-900">
                    <span data-seg={s.id} data-side="source" className="whitespace-pre-wrap">{s.source_text}</span>
                  </p>

                  {/* Translation */}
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
                          <button className={btn.primary} disabled={saving} onClick={save}>
                            {saving ? "Saving…" : "Save & re-voice"}
                          </button>
                          <button className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : target === null ? (
                      <p className="text-[15px] leading-7 text-slate-400">Not translated yet</p>
                    ) : (
                      <p className="text-[15px] leading-7 text-purple-800">
                        <span data-seg={s.id} data-side="target" className="whitespace-pre-wrap">{target}</span>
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
        </div>
      )}
    </section>
  );
}
