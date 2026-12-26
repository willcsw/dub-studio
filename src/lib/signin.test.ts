import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, isThrottled, normalizeEmail, startSignIn, verifySignIn, type SignInDeps } from "./signin";

function fakeDeps(opts: { member?: boolean; counts?: Partial<Record<string, number>>; otpOk?: boolean } = {}) {
  const calls = { sent: [] as string[], recorded: [] as string[], verified: 0 };
  const deps: SignInDeps = {
    member: async (email) =>
      opts.member === false ? null : { id: "m1", email, name: "Will", role: "admin", removed_at: null },
    countAttempts: async () => ({ emailStarts: 0, ipStarts: 0, emailFails: 0, ...opts.counts }),
    record: async (kind) => void calls.recorded.push(kind),
    sendOtp: async (email) => void calls.sent.push(email),
    verifyOtp: async () => {
      calls.verified++;
      return opts.otpOk ? { id: "m1", email: "will@example.com" } : null;
    },
  };
  return { deps, calls };
}

test("normalizes emails and rejects things that aren't one", () => {
  assert.equal(normalizeEmail("  Will@Example.COM "), "will@example.com");
  assert.equal(normalizeEmail("nope"), null);
  assert.equal(normalizeEmail(42), null);
});

test("cleans names so they can't break email headers", () => {
  assert.equal(cleanName("  Lena\r\nBcc: x@y.z "), "LenaBcc: x@y.z");
  assert.equal(cleanName("   "), null);
  assert.equal(cleanName("x".repeat(80))?.length, 60);
});

test("throttles at 3 sends per email, 20 per IP, 5 failed codes", () => {
  assert.equal(isThrottled({ emailStarts: 2, ipStarts: 19, emailFails: 0 }, "start"), false);
  assert.equal(isThrottled({ emailStarts: 3, ipStarts: 0, emailFails: 0 }, "start"), true);
  assert.equal(isThrottled({ emailStarts: 0, ipStarts: 20, emailFails: 0 }, "start"), true);
  assert.equal(isThrottled({ emailStarts: 0, ipStarts: 0, emailFails: 4 }, "verify"), false);
  assert.equal(isThrottled({ emailStarts: 0, ipStarts: 0, emailFails: 5 }, "verify"), true);
});

test("start does not send to non-members", async () => {
  const f = fakeDeps({ member: false });
  await startSignIn("stranger@example.com", "1.2.3.4", f.deps);
  assert.deepEqual(f.calls.sent, []);
});

test("start sends a code to an invited member and records it", async () => {
  const f = fakeDeps();
  await startSignIn("will@example.com", "1.2.3.4", f.deps);
  assert.deepEqual(f.calls.sent, ["will@example.com"]);
  assert.deepEqual(f.calls.recorded, ["start"]);
});

test("start sends nothing when throttled", async () => {
  const f = fakeDeps({ counts: { emailStarts: 3 } });
  await startSignIn("will@example.com", "1.2.3.4", f.deps);
  assert.deepEqual(f.calls.sent, []);
});

test("a locked email can't try codes", async () => {
  const f = fakeDeps({ counts: { emailFails: 5 }, otpOk: true });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", f.deps), { error: "locked" });
  assert.equal(f.calls.verified, 0);
});

test("a wrong code is counted as a failure", async () => {
  const f = fakeDeps({ otpOk: false });
  assert.deepEqual(await verifySignIn("will@example.com", "000000", f.deps), { error: "invalid" });
  assert.deepEqual(f.calls.recorded, ["verify_fail"]);
});

test("a right code signs the member in", async () => {
  const f = fakeDeps({ otpOk: true });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", f.deps), { memberId: "m1" });
});

test("a removed member can't sign in even with a right code", async () => {
  const f = fakeDeps({ otpOk: true });
  f.deps.member = async (email) => ({ id: "m1", email, name: "W", role: "member", removed_at: "2026-01-01" });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", f.deps), { error: "invalid" });
});
