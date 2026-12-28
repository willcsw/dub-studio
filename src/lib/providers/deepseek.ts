/**
 * DeepSeek chat completions (OpenAI-compatible) returning JSON.
 *
 * DeepSeek's JSON mode guarantees valid JSON but not a particular shape, so
 * the schema is included in the instructions and the reply is checked
 * against it here. DeepSeek caches repeated prompt prefixes automatically,
 * so the system prompt and full transcript go first.
 *
 * Both current models think before answering, and the thinking counts
 * against max_tokens, so the cap is high.
 */
import { PipelineError, isRetryableStatus, retryAfterMs } from "@/lib/errors";
import { checkSchema, type JsonSchema } from "@/lib/providers/schema";
import type { ModelAnswer } from "@/lib/providers/chain";

/** An OpenAI-compatible endpoint that serves DeepSeek-style JSON mode. */
export type ChatEndpoint = { label: string; url: string; apiKey: string | undefined; keyName: string; maxTokens: number; modelPrefix: string };

export const DEEPSEEK: () => ChatEndpoint = () => ({
  label: "DeepSeek",
  url: `${(process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com").replace(/\/$/, "")}/chat/completions`,
  apiKey: process.env.DEEPSEEK_API_KEY?.trim(),
  keyName: "DEEPSEEK_API_KEY",
  maxTokens: 32000,
  modelPrefix: "",
});

/** Token Dock gateway (OpenAI-compatible; at most 8,192 output tokens). */
export const TOKENDOCK: () => ChatEndpoint = () => ({
  label: "TokenDock",
  url: `${(process.env.TOKENDOCK_BASE_URL ?? "https://tokendockhq.com/api/v1").replace(/\/$/, "")}/chat/completions`,
  apiKey: process.env.TOKENDOCK_API_KEY?.trim(),
  keyName: "TOKENDOCK_API_KEY",
  maxTokens: 8192,
  modelPrefix: "tokendock/",
});

export async function deepseekJson<T>(opts: {
  model: string;
  system: string;
  context: string;
  prompt: string;
  schema: JsonSchema;
  endpoint?: ChatEndpoint;
  /** Lower than the endpoint's cap for short answers. */
  maxTokens?: number;
  signal?: AbortSignal;
}): Promise<ModelAnswer<T>> {
  const ep = opts.endpoint ?? DEEPSEEK();
  const name = ep.label;
  const apiKey = ep.apiKey;
  if (!apiKey) throw new PipelineError(`${ep.keyName} is not set`);

  const system = `${opts.system}

Reply with a single JSON object only, matching this JSON Schema exactly:
${JSON.stringify(opts.schema)}`;

  let res: Response;
  try {
    res = await fetch(ep.url, {
      method: "POST",
      // Under the time an /advance call has left after starting a batch.
      signal: opts.signal ? AbortSignal.any([AbortSignal.timeout(170_000), opts.signal]) : AbortSignal.timeout(170_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: opts.model,
        max_tokens: Math.min(opts.maxTokens ?? ep.maxTokens, ep.maxTokens),
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: `${opts.context}\n\n${opts.prompt}` },
        ],
      }),
    });
  } catch (err) {
    const timedOut = (err as Error).name === "TimeoutError";
    throw new PipelineError(timedOut ? `${name} took too long to answer.` : `Could not reach ${name}: ${(err as Error).message}`, true);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    // 402 = out of credit: not temporary.
    throw new PipelineError(
      `${name} API error ${res.status}: ${body.slice(0, 500)}`,
      res.status !== 402 && isRetryableStatus(res.status),
      retryAfterMs(res.headers),
    );
  }

  const data = (await res.json()) as {
    model?: string;
    choices?: { finish_reason: string; message: { content?: string | null } }[];
  };
  const choice = data.choices?.[0];
  if (!choice) throw new PipelineError(`${name} returned no answer.`, true);
  if (choice.finish_reason === "length") throw new PipelineError(`${name}'s reply was cut off (too long for one batch).`, true);
  if (choice.finish_reason === "content_filter") {
    throw new PipelineError(`${name} declined this content. Edit the lines and retry.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(choice.message.content ?? "");
  } catch {
    throw new PipelineError(`${name} returned invalid JSON.`, true);
  }
  const problem = checkSchema(parsed, opts.schema);
  if (problem) throw new PipelineError(`${name}'s reply didn't match the expected format (${problem}).`, true);
  return { value: parsed as T, model: `${ep.modelPrefix}${data.model ?? opts.model}` };
}
