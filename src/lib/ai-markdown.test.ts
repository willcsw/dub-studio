import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAiMarkdown } from "./ai-markdown";

test("paragraphs, bullets and bold", () => {
  assert.deepEqual(parseAiMarkdown("Hi **there**\n\n- one\n- **two**"), [
    { type: "p", parts: [{ text: "Hi ", bold: false }, { text: "there", bold: true }] },
    { type: "li", parts: [{ text: "one", bold: false }] },
    { type: "li", parts: [{ text: "two", bold: true }] },
  ]);
});

test("HTML stays literal text", () => {
  assert.deepEqual(parseAiMarkdown("<script>x</script>"), [{ type: "p", parts: [{ text: "<script>x</script>", bold: false }] }]);
});

test("lines in one paragraph keep their breaks; * bullets and unmatched ** are fine", () => {
  assert.deepEqual(parseAiMarkdown("a\nb\n* c\n**open"), [
    { type: "p", parts: [{ text: "a\nb", bold: false }] },
    { type: "li", parts: [{ text: "c", bold: false }] },
    { type: "p", parts: [{ text: "**open", bold: false }] },
  ]);
});
