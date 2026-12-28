/** Ask AI limits and display state, shared by the server and the page. */
export const ASK_LIMIT_PER_DAY = 30;
export const MAX_QUOTE_CHARS = 1000;
export const MAX_QUESTION_CHARS = 500;
/** A pending answer older than this is treated as failed (and may be retried). */
export const PENDING_MS = 120_000;

/** What a thread shows under its comments. */
export function aiState(t: { aiStatus: string | null; aiRequestedAt: string | null }, now: number): "thinking" | "failed" | null {
  if (t.aiStatus === "failed") return "failed";
  if (t.aiStatus !== "pending") return null;
  return t.aiRequestedAt && now - Date.parse(t.aiRequestedAt) < PENDING_MS ? "thinking" : "failed";
}
