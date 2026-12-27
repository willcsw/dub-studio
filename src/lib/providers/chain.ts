/**
 * Language models in priority order. Each request goes to the first model
 * that answers. A lasting failure (no credit, bad key, unknown model,
 * declined content) holds that model for 10 minutes so every batch doesn't
 * pay for a doomed request first; temporary failures don't.
 */
import { PipelineError, errorMessage } from "@/lib/errors";

export type ModelAnswer<T> = { value: T; model: string };
export type Link<T> = { name: string; call: () => Promise<ModelAnswer<T>> };
export type LinkName = "tokendock-kimi" | "tokendock-deepseek" | "deepseek" | "anthropic";

const HOLD_MS = 10 * 60_000;

/** Which models are set up, in priority order: TokenDock Kimi → TokenDock DeepSeek → own DeepSeek → Anthropic. */
export function llmOrder(env: Record<string, string | undefined> = process.env): LinkName[] {
  const has = (k: string) => !!env[k]?.trim();
  const order: LinkName[] = [];
  if (has("TOKENDOCK_API_KEY") && has("TOKENDOCK_KIMI_MODEL")) order.push("tokendock-kimi");
  if (has("TOKENDOCK_API_KEY")) order.push("tokendock-deepseek");
  if (has("DEEPSEEK_API_KEY")) order.push("deepseek");
  if (has("ANTHROPIC_API_KEY")) order.push("anthropic");
  return order;
}

export function createChain(now: () => number = Date.now) {
  const holdUntil = new Map<string, number>();
  return async function run<T>(links: Link<T>[]): Promise<ModelAnswer<T>> {
    const ready = links.filter((l) => (holdUntil.get(l.name) ?? 0) <= now());
    const tryList = ready.length ? ready : links; // everything on hold: try anyway
    const errors: { name: string; err: unknown }[] = [];
    for (const link of tryList) {
      try {
        return await link.call();
      } catch (err) {
        errors.push({ name: link.name, err });
        if (!(err instanceof PipelineError && err.retryable)) holdUntil.set(link.name, now() + HOLD_MS);
        if (link !== tryList[tryList.length - 1]) console.warn(`[llm] ${link.name} failed, trying next: ${errorMessage(err)}`);
      }
    }
    if (errors.length === 1) throw errors[0].err;
    const retryable = errors.some((e) => e.err instanceof PipelineError && e.err.retryable);
    throw new PipelineError(errors.map((e) => `${e.name}: ${errorMessage(e.err)}`).join(" — "), retryable);
  };
}
