import assert from "node:assert/strict";
import { test } from "node:test";
import { type AskDeps, aiState, answerThread, buildAskPrompt, checkAskLimit, cleanAnswer, contextWindow } from "./ask-ai";

const order = ["a", "b", "c", "d", "e", "f", "g", "h"].map((id, idx) => ({ id, idx }));

test("contextWindow pads the selection by two lines each side", () => {
  assert.deepEqual(contextWindow(order, "c", "d"), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(contextWindow(order, "a", "a"), ["a", "b", "c"]);
  assert.deepEqual(contextWindow(order, "h", "h"), ["f", "g", "h"]);
});

test("checkAskLimit allows 30 a day", () => {
  assert.equal(checkAskLimit(29), null);
  assert.equal(checkAskLimit(30), "You've reached today's limit of 30 AI questions.");
});

test("cleanAnswer trims, rejects empty and caps length", () => {
  assert.equal(cleanAnswer("  hi "), "hi");
  assert.equal(cleanAnswer("   "), null);
  const long = cleanAnswer("a".repeat(4000))!;
  assert.equal(long.length, 3901);
  assert.ok(long.endsWith("…"));
});

test("buildAskPrompt carries the selection, lines and history, not names", () => {
  const { system, context, prompt } = buildAskPrompt({
    title: "Ep 1", sourceLang: "Russian", targetLang: "Chinese (Mandarin)", side: "target", quote: "你好",
    question: "Is this natural?",
    lines: [{ idx: 4, source: "Привет", translation: "你好" }],
    history: [{ ai: false, text: "First?" }, { ai: true, text: "Yes." }],
  });
  assert.match(system, /150 words/);
  assert.match(system, /Chinese \(Mandarin\)/);
  assert.match(context, /Привет/);
  assert.match(context, /"idx":4/);
  assert.match(prompt, /你好/);
  assert.match(prompt, /Is this natural\?/);
  assert.match(prompt, /User: First\?/);
  assert.match(prompt, /AI: Yes\./);
});

test("aiState: thinking, then failed after 120 s", () => {
  const t0 = Date.parse("2026-12-29T00:00:00Z");
  const at = new Date(t0).toISOString();
  assert.equal(aiState({ aiStatus: "pending", aiRequestedAt: at }, t0 + 10_000), "thinking");
  assert.equal(aiState({ aiStatus: "pending", aiRequestedAt: at }, t0 + 130_000), "failed");
  assert.equal(aiState({ aiStatus: "failed", aiRequestedAt: at }, t0), "failed");
  assert.equal(aiState({ aiStatus: null, aiRequestedAt: null }, t0), null);
});

const T1 = "2026-12-29T00:00:01.000Z"; // same instant as the stored "+00:00" form

function fakeDeps(over: Partial<AskDeps> = {}) {
  const log: string[] = [];
  const deps: AskDeps = {
    load: async () => ({
      requestedAt: "2026-12-29T00:00:01.000+00:00", jobTitle: "Ep", sourceLang: "ru", targetLang: "zh", side: "target", quote: "你好",
      startSeg: "c", endSeg: "c",
      segments: order.map((o) => ({ ...o, source_text: `s${o.idx}`, draft_text: null, final_text: `t${o.idx}` })),
      comments: [{ ai: false, text: "Explain this" }],
    }),
    ask: async () => ({ value: { answer: "  **Fine.** " }, model: "deepseek-flash" }),
    finish: async (_id, claimedAt, answer, model, askId) => { log.push(`finish ${claimedAt} ${answer} ${model} ${askId}`); return true; },
    fail: async (_id, claimedAt) => { log.push(`fail ${claimedAt}`); },
    ...over,
  };
  return { deps, log };
}

test("answerThread posts the cleaned answer for its claim", async () => {
  const { deps, log } = fakeDeps();
  await answerThread("t1", T1, 7, deps);
  assert.deepEqual(log, [`finish ${T1} **Fine.** deepseek-flash 7`]);
});

test("answerThread marks failure when the model fails or answers empty", async () => {
  const a = fakeDeps({ ask: async () => { throw new Error("down"); } });
  await answerThread("t1", T1, 7, a.deps);
  assert.deepEqual(a.log, [`fail ${T1}`]);
  const b = fakeDeps({ ask: async () => ({ value: { answer: " " }, model: "m" }) });
  await answerThread("t1", T1, 7, b.deps);
  assert.deepEqual(b.log, [`fail ${T1}`]);
});

test("answerThread does nothing for an expired claim", async () => {
  const { deps, log } = fakeDeps({ load: async () => ({ ...(await fakeDeps().deps.load("t1"))!, requestedAt: "2026-12-29T00:00:02.000Z" }) });
  await answerThread("t1", T1, 7, deps);
  assert.deepEqual(log, []);
});

test("answerThread never answers its own answer", async () => {
  const { deps, log } = fakeDeps({ load: async () => ({ ...(await fakeDeps().deps.load("t1"))!, comments: [{ ai: false, text: "Q" }, { ai: true, text: "A" }] }) });
  await answerThread("t1", T1, 7, deps);
  assert.deepEqual(log, [`fail ${T1}`]);
});
