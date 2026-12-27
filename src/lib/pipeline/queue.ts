import { send } from "@vercel/queue";
import type { ChainMessage } from "@/lib/pipeline/runner";
import { isTestMode } from "@/lib/test-mode";

/** Queue topic whose messages each run one chunk of a job (see runner.ts). */
export const ADVANCE_TOPIC = "dub-advance";

/**
 * Queue a chunk of work. The key makes a repeated send of the same step of the
 * same chain a no-op, so a message delivered twice can't fork the chain.
 */
export async function enqueue(msg: ChainMessage, delaySeconds = 0) {
  if (isTestMode()) {
    // Run in this process after the delay. Imported lazily: runner-deps → engine → queue.
    setTimeout(async () => {
      try {
        const [{ runChunk }, { runnerDeps }] = await Promise.all([import("@/lib/pipeline/runner"), import("@/lib/pipeline/runner-deps")]);
        await runChunk(msg, runnerDeps);
      } catch (err) {
        console.error("[queue:test] chunk failed", err);
      }
    }, delaySeconds * 1000);
    return;
  }
  await send(ADVANCE_TOPIC, msg, {
    region: "hnd1",
    delaySeconds,
    idempotencyKey: `${msg.jobId}:${msg.token}:${msg.seq}`,
  });
}
