import assert from "node:assert/strict";
import { test } from "node:test";
import { pieces, rangesBySegment } from "./highlights";

test("a line splits into plain and highlighted pieces", () => {
  assert.deepEqual(pieces("abcdef", [{ threadId: "t", start: 2, end: 4 }]), [
    { text: "ab", threads: [] },
    { text: "cd", threads: ["t"] },
    { text: "ef", threads: [] },
  ]);
});

test("overlapping highlights share the overlap", () => {
  assert.deepEqual(pieces("abcdef", [{ threadId: "t1", start: 0, end: 4 }, { threadId: "t2", start: 2, end: 6 }]), [
    { text: "ab", threads: ["t1"] },
    { text: "cd", threads: ["t1", "t2"] },
    { text: "ef", threads: ["t2"] },
  ]);
});

test("out-of-range highlights are clamped, never crash", () => {
  assert.deepEqual(pieces("abc", [{ threadId: "t", start: 1, end: 99 }]), [
    { text: "a", threads: [] },
    { text: "bc", threads: ["t"] },
  ]);
  assert.deepEqual(pieces("", [{ threadId: "t", start: 0, end: 3 }]), [{ text: "", threads: [] }]);
});

test("a multi-line highlight covers the end of the first line, middle lines, and the start of the last", () => {
  const order = ["a", "b", "c", "d"];
  const lengths = new Map([["a", 10], ["b", 5], ["c", 8], ["d", 4]]);
  const m = rangesBySegment(
    [{ id: "t", side: "target", anchor: { startSeg: "a", startOffset: 6, endSeg: "c", endOffset: 3 } }],
    "target",
    order,
    lengths,
  );
  assert.deepEqual(m.get("a"), [{ threadId: "t", start: 6, end: 10 }]);
  assert.deepEqual(m.get("b"), [{ threadId: "t", start: 0, end: 5 }]);
  assert.deepEqual(m.get("c"), [{ threadId: "t", start: 0, end: 3 }]);
  assert.equal(m.get("d"), undefined);
});

test("threads on the other column or without an anchor are skipped", () => {
  const m = rangesBySegment(
    [
      { id: "s", side: "source", anchor: { startSeg: "a", startOffset: 0, endSeg: "a", endOffset: 2 } },
      { id: "x", side: "target", anchor: null },
    ],
    "target",
    ["a"],
    new Map([["a", 5]]),
  );
  assert.equal(m.size, 0);
});
