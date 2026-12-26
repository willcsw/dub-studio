import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SESSION_COOKIE, createToken, readToken, sessionFromRequest, tokenFromRequest, type MemberRow } from "./auth";

const enc = new TextEncoder();
const b64url = (s: string) => Buffer.from(s).toString("base64url");

async function signRaw(payload: string, secret: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return Buffer.from(await crypto.subtle.sign("HMAC", k, enc.encode(payload))).toString("base64url");
}

beforeEach(() => {
  process.env.STUDIO_SESSION_SECRET = "test-secret-0123456789";
  delete process.env.PASSCODE_LOGIN;
});
afterEach(() => {
  delete process.env.PASSCODE_LOGIN;
});

const member = (over: Partial<MemberRow> = {}): MemberRow => ({
  id: "m1",
  email: "will@example.com",
  name: "Will",
  role: "admin",
  removed_at: null,
  ...over,
});

test("a token round-trips to its member id", async () => {
  const t = await createToken("m1");
  assert.deepEqual(await readToken(t.value), { memberId: "m1" });
  assert.equal(t.maxAge, 30 * 86_400);
});

test("rejects a token with a tampered signature", async () => {
  const t = await createToken("m1");
  const [payload] = t.value.split(".");
  const forged = `${b64url(JSON.stringify({ v: 2, memberId: "admin", exp: Date.now() + 1e6 }))}.${t.value.split(".")[1]}`;
  assert.equal(await readToken(`${payload}.AAAA`), null);
  assert.equal(await readToken(forged), null);
});

test("rejects an expired token", async () => {
  const payload = b64url(JSON.stringify({ v: 2, memberId: "m1", exp: Date.now() - 1000 }));
  assert.equal(await readToken(`${payload}.${await signRaw(payload, "test-secret-0123456789")}`), null);
});

test("rejects v1 payload unless PASSCODE_LOGIN=1", async () => {
  const payload = b64url(JSON.stringify({ n: "Lena", exp: Date.now() + 1e6 }));
  const value = `${payload}.${await signRaw(payload, "test-secret-0123456789")}`;
  assert.equal(await readToken(value), null);
  process.env.PASSCODE_LOGIN = "1";
  assert.deepEqual(await readToken(value), { legacyName: "Lena" });
});

test("reads the token from a Bearer header before the cookie", () => {
  const req = new Request("https://x.test/api/jobs", {
    headers: { authorization: "Bearer abc.def", cookie: `${SESSION_COOKIE}=ghi.jkl` },
  });
  assert.equal(tokenFromRequest(req), "abc.def");
  const cookieOnly = new Request("https://x.test/api/jobs", { headers: { cookie: `a=1; ${SESSION_COOKIE}=ghi.jkl` } });
  assert.equal(tokenFromRequest(cookieOnly), "ghi.jkl");
});

test("rejects a removed member", async () => {
  const t = await createToken("m1");
  const req = new Request("https://x.test/api/jobs", { headers: { authorization: `Bearer ${t.value}` } });
  assert.equal(await sessionFromRequest(req, async () => member({ removed_at: "2026-12-26T00:00:00Z" })), null);
  assert.equal(await sessionFromRequest(req, async () => null), null);
});

test("an active member's session comes from the database row", async () => {
  const t = await createToken("m1");
  const req = new Request("https://x.test/api/jobs", { headers: { authorization: `Bearer ${t.value}` } });
  assert.deepEqual(await sessionFromRequest(req, async () => member({ name: "Will C", role: "member" })), {
    memberId: "m1",
    email: "will@example.com",
    name: "Will C",
    role: "member",
  });
});

test("refuses to sign tokens without a session secret, even with the passcode set", async () => {
  delete process.env.STUDIO_SESSION_SECRET;
  process.env.PASSCODE_LOGIN = "1";
  process.env.STUDIO_PASSCODE = "shared-passcode";
  await assert.rejects(createToken("m1"), /STUDIO_SESSION_SECRET/);
  delete process.env.STUDIO_PASSCODE;
});

test("a malformed cookie reads as signed out instead of crashing", () => {
  const req = new Request("https://x.test/", { headers: { cookie: `${SESSION_COOKIE}=%E0%A4%A` } });
  assert.equal(tokenFromRequest(req), undefined);
});
