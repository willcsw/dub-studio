/**
 * Comment anchors: a range of characters in one column of the transcript,
 * possibly across several lines. Offsets are JavaScript (UTF-16) string
 * indices into the exact stored text of each line.
 */
export type Anchor = { startSeg: string; startOffset: number; endSeg: string; endOffset: number };

/** The text an anchor covers, lines joined with "\n"; null if it doesn't fit. */
export function quoteOf(texts: Map<string, string>, order: string[], a: Anchor): string | null {
  const i = order.indexOf(a.startSeg);
  const j = order.indexOf(a.endSeg);
  if (i < 0 || j < 0 || j < i) return null;
  const first = texts.get(a.startSeg);
  const last = texts.get(a.endSeg);
  if (first === undefined || last === undefined) return null;
  if (a.startOffset < 0 || a.startOffset > first.length || a.endOffset < 0 || a.endOffset > last.length) return null;
  if (i === j) return a.startOffset < a.endOffset ? first.slice(a.startOffset, a.endOffset) : null;
  const middle = order.slice(i + 1, j).map((id) => texts.get(id) ?? "");
  return [first.slice(a.startOffset), ...middle, last.slice(0, a.endOffset)].join("\n");
}

/**
 * Check a new comment's selection against the current text. If the page was
 * stale, a single-line quote is found again in its line (nearest occurrence).
 */
export function verifyAnchor(texts: Map<string, string>, order: string[], a: Anchor, clientQuote: string): Anchor | null {
  if (!clientQuote) return null;
  if (quoteOf(texts, order, a) === clientQuote) return a;
  if (clientQuote.includes("\n")) return null;
  const text = texts.get(a.startSeg);
  if (text === undefined) return null;
  let best = -1;
  for (let at = text.indexOf(clientQuote); at >= 0; at = text.indexOf(clientQuote, at + 1)) {
    if (best < 0 || Math.abs(at - a.startOffset) < Math.abs(best - a.startOffset)) best = at;
  }
  return best < 0 ? null : { startSeg: a.startSeg, startOffset: best, endSeg: a.startSeg, endOffset: best + clientQuote.length };
}

/** Where old and new text differ: common prefix length p and suffix length q. */
function changedRegion(old: string, next: string) {
  const max = Math.min(old.length, next.length);
  let p = 0;
  while (p < max && old[p] === next[p]) p++;
  let q = 0;
  while (q < max - p && old[old.length - 1 - q] === next[next.length - 1 - q]) q++;
  return { p, q };
}

/**
 * Map one edge of a range through an edit, like Google Docs: text inserted
 * before it shifts it; an edit spanning the edge snaps it to the edit's
 * boundary, so a replaced range covers the replacement.
 */
export function remapOffset(old: string, next: string, offset: number, edge: "start" | "end"): number {
  const { p, q } = changedRegion(old, next);
  const pureInsert = p === old.length - q; // nothing removed, only text added at p
  // Text typed exactly at a highlight's start goes before it, not into it.
  if (edge === "start" && pureInsert && offset === p) return offset + (next.length - old.length);
  if (offset <= p) return offset;
  if (offset >= old.length - q) return offset + (next.length - old.length);
  return edge === "start" ? p : next.length - q;
}

/** Map a range within one line's text; null when its text was deleted entirely. */
export function remapRange(old: string, next: string, start: number, end: number): { start: number; end: number } | null {
  const s = remapOffset(old, next, start, "start");
  const e = remapOffset(old, next, end, "end");
  return s < e ? { start: s, end: e } : null;
}

/** Does the anchor include this line (first, last, or any line between)? */
export function anchorCovers(order: string[], a: Anchor, segId: string): boolean {
  const i = order.indexOf(a.startSeg);
  const j = order.indexOf(a.endSeg);
  const k = order.indexOf(segId);
  return i >= 0 && k >= i && k <= j;
}
