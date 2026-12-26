/**
 * Runs jobs on the server. Each queue message asks for one chunk of work
 * (one advanceJob call, up to ~4 minutes); after it, the runner queues the
 * next message itself: right away, after a wait, or not at all.
 *
 * Every message carries the job's run_token. Starting or restarting a job
 * writes a new token, so messages from an older chain are dropped and only
 * one chain advances a job.
 */
import { nextDelay } from "@/lib/pipeline/chain";
import type { AdvanceResult } from "@/lib/pipeline/engine";

export type ChainMessage = { jobId: string; token: string; seq: number };

export type RunnerDeps = {
  /** The job's current run_token; null when the job no longer exists. */
  currentToken(jobId: string): Promise<string | null>;
  advance(jobId: string): Promise<AdvanceResult>;
  enqueue(msg: ChainMessage, delaySeconds: number): Promise<void>;
};

export async function runChunk(msg: ChainMessage, deps: RunnerDeps): Promise<void> {
  if ((await deps.currentToken(msg.jobId)) !== msg.token) return;

  const started = Date.now();
  let result: AdvanceResult;
  try {
    result = await deps.advance(msg.jobId);
  } catch (err) {
    if ((await deps.currentToken(msg.jobId)) === null) return; // deleted mid-chunk
    throw err;
  }
  const step = "step" in result ? result.step : "-";
  console.log(`[runner] job ${msg.jobId} #${msg.seq} ${step} ${result.state} ${Date.now() - started}ms`);

  const delay = nextDelay(result);
  if (delay === null) return;
  if ((await deps.currentToken(msg.jobId)) !== msg.token) return;
  await deps.enqueue({ ...msg, seq: msg.seq + 1 }, delay);
}
