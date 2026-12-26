import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanBody, parseAnchor } from "./comment-input";

const id = "11111111-2222-3333-4444-555555555555";

test("comment bodies are trimmed and limited", () => {
  assert.equal(cleanBody("  hi  "), "hi");
  assert.equal(cleanBody("   "), null);
  assert.equal(cleanBody("x".repeat(4001)), null);
  assert.equal(cleanBody(5), null);
});

test("anchors must have real ids and whole, non-negative offsets", () => {
  assert.deepEqual(parseAnchor({ startSeg: id, startOffset: 1, endSeg: id, endOffset: 4 }), { startSeg: id, startOffset: 1, endSeg: id, endOffset: 4 });
  assert.equal(parseAnchor({ startSeg: "x", startOffset: 1, endSeg: id, endOffset: 4 }), null);
  assert.equal(parseAnchor({ startSeg: id, startOffset: -1, endSeg: id, endOffset: 4 }), null);
  assert.equal(parseAnchor({ startSeg: id, startOffset: 1.5, endSeg: id, endOffset: 4 }), null);
  assert.equal(parseAnchor(null), null);
});
