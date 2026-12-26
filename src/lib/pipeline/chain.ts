import type { AdvanceResult } from "@/lib/pipeline/engine";

/**
 * After one chunk of work, how many seconds until the next one runs.
 * null means stop: the job is done, or it needs a person (Retry).
 */
export function nextDelay(result: AdvanceResult): number | null {
  switch (result.state) {
    case "progress":
      return 0;
    case "waiting":
      return Math.max(1, Math.ceil(result.waitMs / 1000));
    case "failed":
      return result.willRetry ? 5 : null;
    case "busy":
      return 30;
    case "idle":
      return null;
  }
}
