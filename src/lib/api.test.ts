import assert from "node:assert/strict";
import { test } from "node:test";
import { originAllowed } from "./api";

const req = (method: string, headers: Record<string, string>) =>
  new Request("https://dub.test/api/jobs", { method, headers });

test("cookie-authenticated writes must come from this site", () => {
  assert.equal(originAllowed(req("POST", { origin: "https://dub.test", cookie: "s=1" })), true);
  assert.equal(originAllowed(req("POST", { origin: "https://evil.test", cookie: "s=1" })), false);
  assert.equal(originAllowed(req("DELETE", { cookie: "s=1" })), false);
});

test("reads and Bearer-token requests skip the origin check", () => {
  assert.equal(originAllowed(req("GET", { origin: "https://evil.test" })), true);
  assert.equal(originAllowed(req("POST", { authorization: "Bearer abc.def" })), true);
});
