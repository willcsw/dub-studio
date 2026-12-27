import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { createLegacyToken, createToken, readToken } from "./auth";
import { refreshSession } from "./refresh";

const enc = new TextEncoder();
const SECRET = "test-secret-0123456789";

async function signedToken(data: Record<string, unknown>) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  const k = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = Buffer.from(await crypto.subtle.sign("HMAC", k, enc.encode(payload))).toString("base64url");
  return `${payload}.${sig}`;
}

const active = async () => ({ removed_at: null });

beforeEach(() => {
  process.env.STUDIO_SESSION_SECRET = SECRET;
  delete process.env.PASSCODE_LOGIN;
});
afterEach(() => {
  delete process.env.PASSCODE_LOGIN;
});

test("a valid token for an active member yields a fresh token with a later expiry", async () => {
  const oldExp = Date.now() + 60_000;
  const old = await signedToken({ v: 2, memberId: "m1", exp: oldExp });
  const res = await refreshSession(old, active);
  assert.ok("token" in res);
  assert.deepEqual(await readToken(res.token), { memberId: "m1" });
  const exp = JSON.parse(Buffer.from(res.token.split(".")[0], "base64url").toString()).exp;
  assert.ok(exp > oldExp);
});

test("a removed member cannot refresh", async () => {
  const t = await createToken("m1");
  assert.deepEqual(await refreshSession(t.value, async () => ({ removed_at: "2026-01-01" })), { error: "unauthorized" });
  assert.deepEqual(await refreshSession(t.value, async () => null), { error: "unauthorized" });
});

test("a legacy passcode token cannot refresh", async () => {
  process.env.PASSCODE_LOGIN = "1";
  const t = await createLegacyToken("Will");
  assert.deepEqual(await readToken(t.value), { legacyName: "Will" });
  assert.deepEqual(await refreshSession(t.value, active), { error: "unauthorized" });
});

test("an expired token cannot refresh", async () => {
  const old = await signedToken({ v: 2, memberId: "m1", exp: Date.now() - 1000 });
  assert.deepEqual(await refreshSession(old, active), { error: "unauthorized" });
});

test("garbage and missing tokens cannot refresh", async () => {
  assert.deepEqual(await refreshSession("garbage", active), { error: "unauthorized" });
  assert.deepEqual(await refreshSession("a.b", active), { error: "unauthorized" });
  assert.deepEqual(await refreshSession(null, active), { error: "unauthorized" });
});
