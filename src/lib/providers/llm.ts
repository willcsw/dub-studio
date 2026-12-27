/**
 * The language model behind the glossary, translation and review steps.
 * LLM_PROVIDER picks the primary model, Claude (default) or DeepSeek; the
 * other one is the fallback when its API key is set. Both return JSON
 * matching the given schema, plus the model that actually answered.
 */
import { config } from "@/config/pipeline";
import { claudeJson } from "@/lib/providers/claude";
import { deepseekJson } from "@/lib/providers/deepseek";
import { createFallback, type ModelAnswer } from "@/lib/providers/fallback";
import type { JsonSchema } from "@/lib/providers/schema";

const withFallback = createFallback();

export async function llmJson<T>(opts: {
  /** "translate" covers the glossary too; "review" is the AI review step. */
  task: "translate" | "review";
  system: string;
  /** Large, stable context (the full transcript), sent first so it can be cached. */
  context: string;
  prompt: string;
  schema: JsonSchema;
}): Promise<ModelAnswer<T>> {
  const deepseek = () =>
    deepseekJson<T>({ ...opts, model: opts.task === "review" ? config.deepseekReviewModel : config.deepseekTranslateModel });
  const claude = () => claudeJson<T>({ ...opts, effort: opts.task === "review" ? config.reviewEffort : config.translateEffort });
  if (config.llmProvider === "deepseek") return withFallback(deepseek, process.env.ANTHROPIC_API_KEY ? claude : null);
  return withFallback(claude, process.env.DEEPSEEK_API_KEY ? deepseek : null);
}
