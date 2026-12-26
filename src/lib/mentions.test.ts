import assert from "node:assert/strict";
import { test } from "node:test";
import { mentionIds, mentionToken, splitBody } from "./mentions";

test("a mention token round-trips", () => {
  const t = mentionToken({ id: "abc-1", name: "Lena K" });
  assert.equal(t, "@[Lena K](member:abc-1)");
  assert.deepEqual(mentionIds(`hi ${t} and ${t}`), ["abc-1"]);
});

test("names can't break the token format", () => {
  assert.equal(mentionToken({ id: "x", name: "a]b(c)" }), "@[abc](member:x)");
});

test("a body splits into text and mention parts for display", () => {
  assert.deepEqual(splitBody("hey @[Lena](member:1)!"), [
    { text: "hey " },
    { mention: { id: "1", name: "Lena" } },
    { text: "!" },
  ]);
  assert.deepEqual(splitBody("no mentions"), [{ text: "no mentions" }]);
});
