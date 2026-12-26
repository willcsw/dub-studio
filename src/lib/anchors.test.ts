import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorCovers, quoteOf, remapOffset, remapRange, verifyAnchor, type Anchor } from "./anchors";

test("typing before the range shifts it", () => {
  assert.deepEqual(remapRange("abc XYZ", "ab-c XYZ", 4, 7), { start: 5, end: 8 });
});

test("an edit inside the range resizes it", () => {
  assert.deepEqual(remapRange("the red car", "the crimson car", 4, 7), { start: 4, end: 11 });
});

test("replacing exactly the commented words moves the highlight onto the new words", () => {
  const old = "Линии Wahaha встали.";
  const next = "Линии Wahaha остановились.";
  const r = remapRange(old, next, 13, 19)!;
  assert.equal(next.slice(r.start, r.end), "остановились");
});

test("deleting all the commented words loses the anchor", () => {
  assert.equal(remapRange("keep this gone", "keep this ", 10, 14), null);
});

test("edits after the range leave it alone", () => {
  assert.deepEqual(remapRange("hello world", "hello world!!", 0, 5), { start: 0, end: 5 });
});

test("trimming leading spaces shifts the range", () => {
  assert.deepEqual(remapRange("  hi there", "hi there", 5, 10), { start: 3, end: 8 });
});

test("offsets are UTF-16 code units, so astral characters count as two", () => {
  const s = "𠀋 字";
  assert.equal(s.slice(3, 4), "字");
  assert.deepEqual(remapRange(s, "新𠀋 字", 3, 4), { start: 4, end: 5 });
  assert.equal(remapOffset(s, s, 3, "start"), 3);
});

const texts = new Map([
  ["a", "第一行文字"],
  ["b", "second line"],
  ["c", "third"],
]);
const order = ["a", "b", "c"];

test("a quote spanning lines joins them with newlines", () => {
  const a: Anchor = { startSeg: "a", startOffset: 3, endSeg: "b", endOffset: 6 };
  assert.equal(quoteOf(texts, order, a), "文字\nsecond");
  assert.equal(quoteOf(texts, order, { startSeg: "b", startOffset: 0, endSeg: "b", endOffset: 99 }), null);
  assert.equal(quoteOf(texts, order, { startSeg: "x", startOffset: 0, endSeg: "b", endOffset: 1 }), null);
  assert.equal(quoteOf(texts, order, { startSeg: "b", startOffset: 0, endSeg: "a", endOffset: 1 }), null);
});

test("a stale selection is re-found by its quote", () => {
  const stale: Anchor = { startSeg: "b", startOffset: 0, endSeg: "b", endOffset: 4 };
  assert.deepEqual(verifyAnchor(texts, order, stale, "line"), { startSeg: "b", startOffset: 7, endSeg: "b", endOffset: 11 });
  assert.deepEqual(verifyAnchor(texts, order, { ...stale, endOffset: 6 }, "second"), { ...stale, endOffset: 6 });
});

test("a stale multi-line selection that no longer matches is rejected", () => {
  const a: Anchor = { startSeg: "a", startOffset: 3, endSeg: "b", endOffset: 6 };
  assert.equal(verifyAnchor(texts, order, a, "zzz\nsecond"), null);
  assert.equal(verifyAnchor(texts, order, { startSeg: "b", startOffset: 0, endSeg: "b", endOffset: 4 }, "absent"), null);
});

test("text typed right before a highlight is not pulled into it", () => {
  assert.deepEqual(remapRange("abc XYZ", "abc !XYZ", 4, 7), { start: 5, end: 8 });
});

test("text typed right after a highlight is not pulled into it", () => {
  assert.deepEqual(remapRange("abc XYZ", "abc XYZ!", 4, 7), { start: 4, end: 7 });
});

test("a multi-line highlight covers its middle lines too", () => {
  const order = ["a", "b", "c", "d"];
  const a: Anchor = { startSeg: "a", startOffset: 1, endSeg: "c", endOffset: 2 };
  assert.equal(anchorCovers(order, a, "b"), true);
  assert.equal(anchorCovers(order, a, "a"), true);
  assert.equal(anchorCovers(order, a, "c"), true);
  assert.equal(anchorCovers(order, a, "d"), false);
  assert.equal(anchorCovers(order, a, "zz"), false);
});
