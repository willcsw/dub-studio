import assert from "node:assert/strict";
import { test } from "node:test";
import { fromStored, mentionIds, mentionToken, splitBody, toStored } from "./mentions";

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

test("the comment box shows @Name; saving turns picked names into tokens", () => {
  const picked = [{ id: "1", name: "Lena" }, { id: "2", name: "Ivan Petrov" }];
  assert.equal(toStored("ask @Ivan Petrov and @Lena, not @Bob", picked), "ask @[Ivan Petrov](member:2) and @[Lena](member:1), not @Bob");
  assert.deepEqual(fromStored("hi @[Lena](member:1)"), { text: "hi @Lena", picked: [{ id: "1", name: "Lena" }] });
});
