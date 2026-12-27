import assert from "node:assert/strict";
import { test } from "node:test";
import { PipelineError } from "../errors";
import { createChain, llmOrder } from "./chain";

const ok = (model: string) => ({ name: model, call: async () => ({ value: model, model }) });
const bad = (name: string, msg: string, retryable = false) => ({
  name,
  call: async () => {
    throw new PipelineError(msg, retryable);
  },
});

test("uses the first link that answers", async () => {
  const run = createChain(() => 0);
  assert.equal((await run([ok("a"), ok("b")])).model, "a");
});

test("falls through failures in order", async () => {
  const run = createChain(() => 0);
  assert.equal((await run([bad("a", "no kimi"), bad("b", "busy", true), ok("c"), ok("d")])).model, "c");
});

test("a lasting failure holds that link for 10 minutes; a temporary one doesn't", async () => {
  let now = 0;
  const run = createChain(() => now);
  const calls: string[] = [];
  const link = (name: string, retryable: boolean) => ({
    name,
    call: async () => {
      calls.push(name);
      throw new PipelineError("x", retryable);
    },
  });
  await run([link("lasting", false), link("temp", true), ok("z")]);
  now = 9 * 60_000;
  await run([link("lasting", false), link("temp", true), ok("z")]);
  now = 11 * 60_000;
  await run([link("lasting", false), link("temp", true), ok("z")]);
  assert.deepEqual(calls, ["lasting", "temp", "temp", "lasting", "temp"]);
});

test("if every link is on hold, they are tried anyway", async () => {
  let now = 0;
  const run = createChain(() => now);
  await assert.rejects(run([bad("a", "no credit")]));
  now = 60_000;
  let tried = false;
  await run([{ name: "a", call: async () => ((tried = true), { value: 1, model: "a" }) }]);
  assert.equal(tried, true);
});

test("when all fail, the error names each and is retryable if any was", async () => {
  const run = createChain(() => 0);
  await assert.rejects(run([bad("a", "A down"), bad("b", "B busy", true)]), (e: Error) =>
    e instanceof PipelineError && e.retryable && /A down/.test(e.message) && /B busy/.test(e.message),
  );
});

test("a single link passes its error through unchanged", async () => {
  const run = createChain(() => 0);
  await assert.rejects(run([bad("a", "only one")]), (e: Error) => e.message === "only one");
});

test("llmOrder: TokenDock Kimi → TokenDock DeepSeek → own DeepSeek → Anthropic, skipping what isn't set up", () => {
  const all = { TOKENDOCK_API_KEY: "t", TOKENDOCK_KIMI_MODEL: "kimi-k2", DEEPSEEK_API_KEY: "d", ANTHROPIC_API_KEY: "a" };
  assert.deepEqual(llmOrder(all), ["tokendock-kimi", "tokendock-deepseek", "deepseek", "anthropic"]);
  assert.deepEqual(llmOrder({ ...all, TOKENDOCK_KIMI_MODEL: "" }), ["tokendock-deepseek", "deepseek", "anthropic"]);
  assert.deepEqual(llmOrder({ ANTHROPIC_API_KEY: "a" }), ["anthropic"]);
  assert.deepEqual(llmOrder({ TOKENDOCK_API_KEY: " ", DEEPSEEK_API_KEY: "d" }), ["deepseek"]);
});
