/**
 * The language model behind the glossary, translation and review steps.
 * LLM_PROVIDER picks Claude (default) or DeepSeek; both return JSON matching
 * the given schema.
 */
import { config } from "@/config/pipeline";
import { claudeJson } from "@/lib/providers/claude";
import { deepseekJson } from "@/lib/providers/deepseek";
import type { JsonSchema } from "@/lib/providers/schema";

export async function llmJson<T>(opts: {
  /** "translate" covers the glossary too; "review" is the AI review step. */
  task: "translate" | "review";
  system: string;
  /** Large, stable context (the full transcript), sent first so it can be cached. */
  context: string;
  prompt: string;
  schema: JsonSchema;
}): Promise<T> {
  if (config.llmProvider === "deepseek") {
    return deepseekJson<T>({
      ...opts,
      model: opts.task === "review" ? config.deepseekReviewModel : config.deepseekTranslateModel,
    });
  }
  return claudeJson<T>({
    ...opts,
    effort: opts.task === "review" ? config.reviewEffort : config.translateEffort,
  });
}
