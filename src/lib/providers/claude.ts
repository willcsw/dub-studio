/**
 * Claude Messages API over plain fetch, returning JSON that matches a schema
 * (structured outputs). Opus 5.5 thinks adaptively by default; `effort`
 * sets how hard. `fallbacks: "default"` lets the API re-run a request that a
 * safety classifier declines on a suitable fallback model.
 */
import { config } from "@/config/pipeline";
import { PipelineError, isRetryableStatus, retryAfterMs } from "@/lib/errors";
import type { ModelAnswer } from "@/lib/providers/chain";

const API_URL = process.env.ANTHROPIC_BASE_URL
  ? `${process.env.ANTHROPIC_BASE_URL.replace(/\/$/, "")}/v1/messages`
  : "https://api.anthropic.com/v1/messages";

type JsonSchema = Record<string, unknown>;

export async function claudeJson<T>(opts: {
  system: string;
  /** Large, stable context (e.g. the full transcript), cached between calls. */
  context: string;
  prompt: string;
  schema: JsonSchema;
  /** Omit for models without effort control (e.g. Haiku). */
  effort?: string;
  signal?: AbortSignal;
  /** Defaults to config.claudeModel. */
  model?: string;
  maxTokens?: number;
}): Promise<ModelAnswer<T>> {
  const model = opts.model ?? config.claudeModel;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new PipelineError("ANTHROPIC_API_KEY is not set");

  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      signal: opts.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2026-10-21",
        "anthropic-beta": "server-side-fallback-2026-07-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: opts.maxTokens ?? 16000,
        fallbacks: "default",
        output_config: {
          ...(opts.effort ? { effort: opts.effort } : {}),
          format: { type: "json_schema", schema: opts.schema },
        },
        system: [
          { type: "text", text: opts.system },
          { type: "text", text: opts.context, cache_control: { type: "ephemeral" } },
        ],
        messages: [{ role: "user", content: opts.prompt }],
      }),
    });
  } catch (err) {
    throw new PipelineError(`Could not reach Claude: ${(err as Error).message}`, true);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PipelineError(
      `Claude API error ${res.status}: ${body.slice(0, 500)}`,
      isRetryableStatus(res.status),
      retryAfterMs(res.headers),
    );
  }

  const msg = (await res.json()) as {
    model?: string;
    stop_reason: string;
    stop_details?: { category?: string | null; explanation?: string } | null;
    content: { type: string; text?: string }[];
  };

  if (msg.stop_reason === "refusal") {
    const why = msg.stop_details?.explanation ?? msg.stop_details?.category ?? "no details";
    throw new PipelineError(`Claude declined this content (${why}). Edit the lines or retry.`);
  }
  if (msg.stop_reason === "max_tokens") {
    throw new PipelineError("Claude's reply was cut off (too long for one batch).", true);
  }

  const text = msg.content.find((b) => b.type === "text")?.text;
  if (!text) throw new PipelineError("Claude returned no text.", true);
  try {
    // With server-side fallback the reply may come from another Claude model.
    return { value: JSON.parse(text) as T, model: msg.model ?? model };
  } catch {
    throw new PipelineError("Claude returned invalid JSON.", true);
  }
}
