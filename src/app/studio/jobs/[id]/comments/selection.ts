import type { Anchor } from "@/lib/anchors";

export type Side = "source" | "target";
export type SelectionDraft = { side: Side; anchor: Anchor; quote: string; rect: DOMRect };

/** Characters from the start of a text span to a DOM position inside it. */
function offsetIn(span: HTMLElement, node: Node, offset: number) {
  const r = document.createRange();
  r.setStart(span, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

/**
 * Turn the browser's text selection inside the document into a comment
 * anchor: one column (the one the selection starts in), possibly several
 * lines. Parts outside the text spans (times, buttons) are ignored.
 */
export function readSelection(root: HTMLElement): SelectionDraft | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;

  const spanOf = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement)?.closest<HTMLElement>("[data-seg]") ?? null;
  const touched = [...root.querySelectorAll<HTMLElement>("[data-seg]")].filter((s) => range.intersectsNode(s));
  if (!touched.length) return null;
  const side = ((spanOf(range.startContainer) ?? touched[0]).dataset.side ?? "target") as Side;
  const spans = touched.filter((s) => s.dataset.side === side);
  if (!spans.length) return null;

  let startOffset = spans[0].contains(range.startContainer) ? offsetIn(spans[0], range.startContainer, range.startOffset) : 0;
  let endOffset = spans.at(-1)!.contains(range.endContainer)
    ? offsetIn(spans.at(-1)!, range.endContainer, range.endOffset)
    : (spans.at(-1)!.textContent ?? "").length;
  // A selection that just touches the next/previous line (e.g. triple-click) shouldn't include it.
  while (spans.length > 1 && endOffset === 0) {
    spans.pop();
    endOffset = (spans.at(-1)!.textContent ?? "").length;
  }
  while (spans.length > 1 && startOffset >= (spans[0].textContent ?? "").length) {
    spans.shift();
    startOffset = 0;
  }

  const parts = spans.map((s, i) => {
    const t = s.textContent ?? "";
    return t.slice(i === 0 ? startOffset : 0, i === spans.length - 1 ? endOffset : t.length);
  });
  const quote = parts.join("\n");
  if (!quote.replace(/\n/g, "").trim()) return null;
  return {
    side,
    anchor: { startSeg: spans[0].dataset.seg!, startOffset, endSeg: spans.at(-1)!.dataset.seg!, endOffset },
    quote,
    rect: range.getBoundingClientRect(),
  };
}
