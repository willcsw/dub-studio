/**
 * Place comment cards in the margin like Google Docs: each beside its
 * highlight, pushed down to avoid overlapping. A focused card sits exactly
 * beside its highlight and the cards above it move up to make room.
 */
export function layoutThreads(
  items: { id: string; top: number; height: number }[],
  gap = 8,
  focusedId?: string | null,
): Record<string, number> {
  const sorted = [...items].sort((a, b) => a.top - b.top || a.id.localeCompare(b.id));
  const tops = new Array<number>(sorted.length);
  const f = focusedId ? sorted.findIndex((i) => i.id === focusedId) : -1;
  const pivot = f >= 0 ? f : 0;

  tops[pivot] = sorted[pivot]?.top ?? 0;
  for (let i = pivot + 1; i < sorted.length; i++) {
    tops[i] = Math.max(sorted[i].top, tops[i - 1] + sorted[i - 1].height + gap);
  }
  for (let i = pivot - 1; i >= 0; i--) {
    tops[i] = Math.min(sorted[i].top, tops[i + 1] - gap - sorted[i].height);
  }
  return Object.fromEntries(sorted.map((s, i) => [s.id, tops[i]]));
}
