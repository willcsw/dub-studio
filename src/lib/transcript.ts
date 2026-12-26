import type { SegmentRow } from "@/lib/pipeline/types";

export type LineFilter = "all" | "flagged" | "fixed" | "long" | "edited";

const num = (v: unknown) => Number(v ?? 0);

/** The translation people see: the reviewed text, else the first draft. */
export function displayedTarget(s: SegmentRow): string | null {
  return s.final_text ?? s.draft_text;
}

/** The voiced line runs noticeably longer than the original line's slot. */
export function isLong(s: SegmentRow): boolean {
  return s.tts_status === "done" && num(s.tts_duration_s) > num(s.end_s) - num(s.start_s) + 0.3;
}

const matches: Record<Exclude<LineFilter, "all">, (s: SegmentRow) => boolean> = {
  flagged: (s) => s.review_status === "flagged",
  fixed: (s) => s.review_status === "fixed",
  long: isLong,
  edited: (s) => s.human_edited,
};

export function filterLines(segs: SegmentRow[], f: LineFilter): SegmentRow[] {
  return f === "all" ? segs : segs.filter(matches[f]);
}

export function lineCounts(segs: SegmentRow[]): Record<Exclude<LineFilter, "all">, number> {
  return {
    flagged: segs.filter(matches.flagged).length,
    fixed: segs.filter(matches.fixed).length,
    long: segs.filter(matches.long).length,
    edited: segs.filter(matches.edited).length,
  };
}
