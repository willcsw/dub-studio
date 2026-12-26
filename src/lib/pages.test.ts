import assert from "node:assert/strict";
import { test } from "node:test";
import { chunk, fetchAllPages } from "./pages";

test("fetches every page until a short page", async () => {
  const rows = Array.from({ length: 2345 }, (_, i) => i);
  const seen: [number, number][] = [];
  const all = await fetchAllPages(async (from, to) => (seen.push([from, to]), rows.slice(from, to + 1)), 1000);
  assert.equal(all.length, 2345);
  assert.deepEqual(seen, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test("splits long id lists into chunks", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});
