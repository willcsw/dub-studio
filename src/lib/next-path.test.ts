import assert from "node:assert/strict";
import { test } from "node:test";
import { safeNext } from "./next-path";

test("keeps a path on this site, including its query", () => {
  assert.equal(safeNext("/studio/jobs/1?comment=2"), "/studio/jobs/1?comment=2");
});

test("never redirects to another site", () => {
  for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", "", null]) {
    assert.equal(safeNext(bad), "/studio", String(bad));
  }
});
