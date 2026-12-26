import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdvanceResult } from "./engine";
import { runChunk, type ChainMessage, type RunnerDeps } from "./runner";

const msg: ChainMessage = { jobId: "job-1", token: "tok-a", seq: 3 };

/** Fake job: `tokens` is what the job's run_token reads as on each check. */
function fake(result: AdvanceResult | Error, tokens: (string | null)[]) {
  const sent: { msg: ChainMessage; delaySeconds: number }[] = [];
  let advanced = 0;
  const deps: RunnerDeps = {
    currentToken: async () => (tokens.length > 1 ? tokens.shift()! : tokens[0]),
    advance: async () => {
      advanced++;
      if (result instanceof Error) throw result;
      return result;
    },
    enqueue: async (m, delaySeconds) => void sent.push({ msg: m, delaySeconds }),
  };
  return { deps, sent, advanced: () => advanced };
}

test("runs a chunk and queues the next one with the next sequence number", async () => {
  const f = fake({ state: "progress", step: "synthesize", done: false }, ["tok-a"]);
  await runChunk(msg, f.deps);
  assert.equal(f.advanced(), 1);
  assert.deepEqual(f.sent, [{ msg: { jobId: "job-1", token: "tok-a", seq: 4 }, delaySeconds: 0 }]);
});

test("delays the next chunk while a step backs off", async () => {
  const f = fake({ state: "waiting", step: "translate", waitMs: 20_000 }, ["tok-a"]);
  await runChunk(msg, f.deps);
  assert.equal(f.sent[0].delaySeconds, 20);
});

test("stops the chain when the job is done", async () => {
  const f = fake({ state: "idle", status: "done" }, ["tok-a"]);
  await runChunk(msg, f.deps);
  assert.equal(f.sent.length, 0);
});

test("ignores a message from an older chain without doing any work", async () => {
  const f = fake({ state: "progress", step: "synthesize", done: false }, ["tok-b"]);
  await runChunk(msg, f.deps);
  assert.equal(f.advanced(), 0);
  assert.equal(f.sent.length, 0);
});

test("stops quietly when the job was deleted", async () => {
  const f = fake({ state: "progress", step: "synthesize", done: false }, [null]);
  await runChunk(msg, f.deps);
  assert.equal(f.advanced(), 0);
  assert.equal(f.sent.length, 0);
});

test("does not continue if the job was restarted while the chunk ran", async () => {
  const f = fake({ state: "progress", step: "synthesize", done: false }, ["tok-a", "tok-b"]);
  await runChunk(msg, f.deps);
  assert.equal(f.advanced(), 1);
  assert.equal(f.sent.length, 0);
});

test("stops quietly when the job disappears during the chunk", async () => {
  const f = fake(new Error("Job not found"), ["tok-a", null]);
  await runChunk(msg, f.deps);
  assert.equal(f.sent.length, 0);
});

test("lets other errors through so the queue retries the message", async () => {
  const f = fake(new Error("fetch failed"), ["tok-a"]);
  await assert.rejects(runChunk(msg, f.deps), /fetch failed/);
});
