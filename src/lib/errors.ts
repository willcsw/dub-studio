/**
 * An error from an outside service. `retryable` marks temporary failures
 * (rate limits, overload, timeouts) that the pipeline retries automatically.
 */
export class PipelineError extends Error {
  constructor(
    message: string,
    public retryable = false,
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = "PipelineError";
  }
}

export function isRetryableStatus(status: number) {
  return status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

export function retryAfterMs(headers: Headers): number | undefined {
  const v = headers.get("retry-after");
  if (!v) return undefined;
  const secs = Number(v);
  return Number.isFinite(secs) ? secs * 1000 : undefined;
}

export function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}
