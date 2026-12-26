import { handleCallback } from "@vercel/queue";
import { advanceJob } from "@/lib/pipeline/engine";
import { enqueue } from "@/lib/pipeline/queue";
import { runChunk, type ChainMessage, type RunnerDeps } from "@/lib/pipeline/runner";
import { db, must } from "@/lib/supabase";

// One chunk of work is up to ~4 minutes (WORK_BUDGET_MS).
export const maxDuration = 300;

const deps: RunnerDeps = {
  async currentToken(jobId) {
    const row = must(await db().from("dub_jobs").select("run_token").eq("id", jobId).maybeSingle()) as {
      run_token: string | null;
    } | null;
    return row ? (row.run_token ?? "") : null;
  },
  advance: advanceJob,
  enqueue,
};

/**
 * Queue consumer for the "dub-advance" topic (see vercel.json). Only Vercel's
 * queue service can deliver to it. If the handler throws (database down, …)
 * the message is retried with backoff, and dropped after 5 deliveries; the
 * daily keepalive restarts any job that got stuck that way.
 */
export const POST = handleCallback<ChainMessage>((msg) => runChunk(msg, deps), {
  retry: (err, meta) => {
    console.error(`[runner] delivery ${meta.deliveryCount} failed:`, err);
    if (meta.deliveryCount >= 5) return { acknowledge: true };
    return { afterSeconds: Math.min(300, 15 * 2 ** (meta.deliveryCount - 1)) };
  },
});
