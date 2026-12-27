import { handleCallback } from "@vercel/queue";
import { runChunk, type ChainMessage } from "@/lib/pipeline/runner";
import { runnerDeps } from "@/lib/pipeline/runner-deps";

// One chunk of work is up to ~4 minutes (WORK_BUDGET_MS).
export const maxDuration = 300;

/**
 * Queue consumer for the "dub-advance" topic (see vercel.json). Only Vercel's
 * queue service can deliver to it. If the handler throws (database down, …)
 * the message is retried with backoff, and dropped after 5 deliveries; the
 * daily keepalive restarts any job that got stuck that way.
 */
export const POST = handleCallback<ChainMessage>((msg) => runChunk(msg, runnerDeps), {
  retry: (err, meta) => {
    console.error(`[runner] delivery ${meta.deliveryCount} failed:`, err);
    if (meta.deliveryCount >= 5) return { acknowledge: true };
    return { afterSeconds: Math.min(300, 15 * 2 ** (meta.deliveryCount - 1)) };
  },
});
