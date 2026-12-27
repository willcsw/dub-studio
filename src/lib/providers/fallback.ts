/**
 * Try the primary language model; if it fails, use the fallback. A lasting
 * failure (no credit, bad key, declined content) puts the primary on hold for
 * 10 minutes so every batch doesn't pay for a doomed request first.
 */
import { PipelineError, errorMessage } from "@/lib/errors";

export type ModelAnswer<T> = { value: T; model: string };
type Call<T> = () => Promise<ModelAnswer<T>>;

const HOLD_MS = 10 * 60_000;

export function createFallback(now: () => number = Date.now) {
  let holdUntil = 0;
  return async function run<T>(primary: Call<T>, fallback: Call<T> | null): Promise<ModelAnswer<T>> {
    if (!fallback) return primary();
    let first: unknown = null;
    if (now() >= holdUntil) {
      try {
        return await primary();
      } catch (err) {
        first = err;
        const temporary = err instanceof PipelineError && err.retryable;
        if (!temporary) holdUntil = now() + HOLD_MS;
        console.warn(`[llm] primary model failed, using fallback: ${errorMessage(err)}`);
      }
    }
    try {
      return await fallback();
    } catch (err) {
      if (!first) throw err;
      const retryable = (first instanceof PipelineError && first.retryable) || (err instanceof PipelineError && err.retryable);
      throw new PipelineError(`${errorMessage(first)} — fallback also failed: ${errorMessage(err)}`, retryable);
    }
  };
}
