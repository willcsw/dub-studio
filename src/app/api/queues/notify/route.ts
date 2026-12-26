import { handleCallback } from "@vercel/queue";
import { deliver, type NotifyEvent } from "@/lib/notify";

/**
 * Queue consumer for "dub-notify" (see vercel.json): sends comment emails.
 * Retried with backoff on failure, dropped after 5 deliveries.
 */
export const POST = handleCallback<NotifyEvent>((event) => deliver(event), {
  retry: (err, meta) => {
    console.error(`[notify] delivery ${meta.deliveryCount} failed:`, err);
    if (meta.deliveryCount >= 5) return { acknowledge: true };
    return { afterSeconds: Math.min(600, 30 * 2 ** (meta.deliveryCount - 1)) };
  },
});
