import { send } from "@vercel/queue";
import type { ChainMessage } from "@/lib/pipeline/runner";

/** Queue topic whose messages each run one chunk of a job (see runner.ts). */
export const ADVANCE_TOPIC = "dub-advance";

/**
 * Queue a chunk of work. The key makes a repeated send of the same step of the
 * same chain a no-op, so a message delivered twice can't fork the chain.
 */
export async function enqueue(msg: ChainMessage, delaySeconds = 0) {
  await send(ADVANCE_TOPIC, msg, {
    region: "hnd1",
    delaySeconds,
    idempotencyKey: `${msg.jobId}:${msg.token}:${msg.seq}`,
  });
}
