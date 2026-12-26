import type { Anchor } from "@/lib/anchors";

export type Range = { threadId: string; start: number; end: number };
export type Piece = { text: string; threads: string[] };

/** Split one line's text at highlight boundaries (overlaps allowed). */
export function pieces(text: string, ranges: Range[]): Piece[] {
  const clamped = ranges
    .map((r) => ({ ...r, start: Math.max(0, Math.min(r.start, text.length)), end: Math.max(0, Math.min(r.end, text.length)) }))
    .filter((r) => r.start < r.end);
  const cuts = [...new Set([0, text.length, ...clamped.flatMap((r) => [r.start, r.end])])].sort((a, b) => a - b);
  const out: Piece[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    out.push({ text: text.slice(a, b), threads: clamped.filter((r) => r.start <= a && r.end >= b).map((r) => r.threadId) });
  }
  return out.length ? out : [{ text, threads: [] }];
}

/** Each line's highlight ranges for one column, from threads' anchors. */
export function rangesBySegment(
  threads: { id: string; side: "source" | "target"; anchor: Anchor | null }[],
  side: "source" | "target",
  order: string[],
  lengths: Map<string, number>,
): Map<string, Range[]> {
  const out = new Map<string, Range[]>();
  const add = (seg: string, r: Range) => out.set(seg, [...(out.get(seg) ?? []), r]);
  for (const t of threads) {
    if (t.side !== side || !t.anchor) continue;
    const i = order.indexOf(t.anchor.startSeg);
    const j = order.indexOf(t.anchor.endSeg);
    if (i < 0 || j < i) continue;
    for (let k = i; k <= j; k++) {
      const seg = order[k];
      const len = lengths.get(seg) ?? 0;
      add(seg, { threadId: t.id, start: k === i ? t.anchor.startOffset : 0, end: k === j ? t.anchor.endOffset : len });
    }
  }
  return out;
}
