import assert from "node:assert/strict";
import { test } from "node:test";
import { PipelineError } from "../errors";
import { createFallback } from "./fallback";

const answer = (model: string) => async () => ({ value: model, model });
const fail = (msg: string, retryable = false) => async () => {
  throw new PipelineError(msg, retryable);
};

test("uses the primary model when it works", async () => {
  const run = createFallback(() => 0);
  assert.deepEqual(await run(answer("claude-opus-5-5"), answer("deepseek-flash")), { value: "claude-opus-5-5", model: "claude-opus-5-5" });
});

test("falls back to the second model when the first fails (e.g. out of credit)", async () => {
  const run = createFallback(() => 0);
  const out = await run(fail("Claude API error 400: credit balance is too low"), answer("deepseek-flash"));
  assert.equal(out.model, "deepseek-flash");
});

test("also falls back on a temporary error", async () => {
  const run = createFallback(() => 0);
  assert.equal((await run(fail("overloaded", true), answer("deepseek-flash"))).model, "deepseek-flash");
});

test("after a lasting failure, skips the first model for 10 minutes, then tries it again", async () => {
  let now = 0;
  const run = createFallback(() => now);
  let primaryCalls = 0;
  const primary = async () => {
    primaryCalls++;
    throw new PipelineError("credit balance is too low");
  };
  await run(primary, answer("deepseek-flash"));
  now = 9 * 60_000;
  await run(primary, answer("deepseek-flash"));
  assert.equal(primaryCalls, 1);
  now = 11 * 60_000;
  await run(primary, answer("deepseek-flash"));
  assert.equal(primaryCalls, 2);
});

test("a temporary error does not put the first model on hold", async () => {
  const run = createFallback(() => 0);
  let primaryCalls = 0;
  const primary = async () => {
    primaryCalls++;
    throw new PipelineError("overloaded", true);
  };
  await run(primary, answer("deepseek-flash"));
  await run(primary, answer("deepseek-flash"));
  assert.equal(primaryCalls, 2);
});

test("when both fail, the error names both and is retryable if either was", async () => {
  const run = createFallback(() => 0);
  await assert.rejects(run(fail("Claude: no credit"), fail("DeepSeek: busy", true)), (e: Error) =>
    e instanceof PipelineError && e.retryable && /Claude: no credit/.test(e.message) && /DeepSeek: busy/.test(e.message),
  );
});

test("with no fallback, the primary error is passed through unchanged", async () => {
  const run = createFallback(() => 0);
  await assert.rejects(run(fail("Claude: no credit"), null), (e: Error) => e.message === "Claude: no credit");
});
