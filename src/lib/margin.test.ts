import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutThreads } from "./margin";

test("cards that don't overlap stay beside their highlights", () => {
  assert.deepEqual(layoutThreads([{ id: "a", top: 0, height: 50 }, { id: "b", top: 100, height: 50 }]), { a: 0, b: 100 });
});

test("overlapping cards stack downward with a gap, in order", () => {
  assert.deepEqual(
    layoutThreads([{ id: "a", top: 0, height: 80 }, { id: "b", top: 10, height: 40 }, { id: "c", top: 20, height: 40 }]),
    { a: 0, b: 88, c: 136 },
  );
});

test("the focused card sits exactly beside its highlight; earlier cards move up", () => {
  assert.deepEqual(
    layoutThreads([{ id: "a", top: 100, height: 80 }, { id: "b", top: 120, height: 40 }, { id: "c", top: 130, height: 40 }], 8, "b"),
    { a: 32, b: 120, c: 168 },
  );
});

test("input order doesn't matter; cards are placed by highlight position", () => {
  assert.deepEqual(layoutThreads([{ id: "b", top: 10, height: 40 }, { id: "a", top: 0, height: 40 }]), { a: 0, b: 48 });
});
