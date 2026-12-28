/**
 * The language model behind the glossary, translation and review steps.
 * Models are tried in priority order (see chain.ts): TokenDock Kimi (when
 * TOKENDOCK_KIMI_MODEL is set) → TokenDock DeepSeek → own DeepSeek →
 * Anthropic. Each returns JSON matching the schema, plus the model that
 * actually answered.
 */
import { config } from "@/config/pipeline";
import { claudeJson } from "@/lib/providers/claude";
import { createChain, llmOrder, type Link, type LinkName, type ModelAnswer } from "@/lib/providers/chain";
import { TOKENDOCK, deepseekJson } from "@/lib/providers/deepseek";
import { fakeLlmJson } from "@/lib/providers/fakes";
import { isTestMode } from "@/lib/test-mode";
import type { JsonSchema } from "@/lib/providers/schema";

const run = createChain();

export async function llmJson<T>(opts: {
  /** "translate" covers the glossary too; "review" is the AI review step. */
  task: "translate" | "review";
  system: string;
  /** Large, stable context (the full transcript), sent first so it can be cached. */
  context: string;
  prompt: string;
  schema: JsonSchema;
}): Promise<ModelAnswer<T>> {
  if (isTestMode()) return fakeLlmJson<T>(opts);
  const deepseekModel = opts.task === "review" ? config.deepseekReviewModel : config.deepseekTranslateModel;
  const calls: Record<LinkName, () => Promise<ModelAnswer<T>>> = {
    "tokendock-kimi": () => deepseekJson<T>({ ...opts, model: process.env.TOKENDOCK_KIMI_MODEL!.trim(), endpoint: TOKENDOCK() }),
    "tokendock-deepseek": () => deepseekJson<T>({ ...opts, model: deepseekModel, endpoint: TOKENDOCK() }),
    deepseek: () => deepseekJson<T>({ ...opts, model: deepseekModel }),
    anthropic: () => claudeJson<T>({ ...opts, effort: opts.task === "review" ? config.reviewEffort : config.translateEffort }),
  };
  const links: Link<T>[] = llmOrder().map((name) => ({ name, call: calls[name] }));
  if (!links.length) throw new Error("No language model is set up: add TOKENDOCK_API_KEY, DEEPSEEK_API_KEY or ANTHROPIC_API_KEY.");
  return run(links);
}

/** Ask AI's own chain, so its failures never hold the translation pipeline's links. */
const runAsk = createChain();

/**
 * Ask AI: short answers from the cheapest models. Skips Kimi and Opus; the
 * Anthropic fallback is Haiku without extended thinking.
 */
export async function llmAsk<T>(opts: {
  system: string;
  context: string;
  prompt: string;
  schema: JsonSchema;
  signal?: AbortSignal;
}): Promise<ModelAnswer<T>> {
  if (isTestMode()) return fakeLlmJson<T>(opts);
  const maxTokens = 1500;
  const calls: Partial<Record<LinkName, () => Promise<ModelAnswer<T>>>> = {
    "tokendock-deepseek": () => deepseekJson<T>({ ...opts, model: config.deepseekTranslateModel, endpoint: TOKENDOCK(), maxTokens }),
    deepseek: () => deepseekJson<T>({ ...opts, model: config.deepseekTranslateModel, maxTokens }),
    anthropic: () => claudeJson<T>({ ...opts, model: ASK_CLAUDE_MODEL, maxTokens }),
  };
  const links: Link<T>[] = llmOrder().flatMap((name) => (calls[name] ? [{ name, call: calls[name] }] : []));
  if (!links.length) throw new Error("No language model is set up for Ask AI.");
  return runAsk(links);
}

export const ASK_CLAUDE_MODEL = "claude-haiku-4-5-20251001";
