import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanName, isThrottled, normalizeEmail, startSignIn, verifySignIn, type SignInDeps } from "./signin";

type Row = { kind: "start" | "verify"; email: string; ip: string | null };

/** In-memory fake: attempts are recorded in `rows`, counts read from them. */
function fakeDeps(opts: { member?: "active" | "removed" | "none"; otpOk?: boolean; rows?: Row[] } = {}) {
  const rows = opts.rows ?? [];
  const calls = { sent: [] as string[], verified: 0 };
  const deps: SignInDeps = {
    member: async (email) =>
      opts.member === "none" ? null
      : { id: "m1", email, name: "Will", role: "admin", removed_at: opts.member === "removed" ? "2026-01-01" : null },
    record: async (kind, email, ip) => {
      await new Promise((r) => setTimeout(r, 1));
      rows.push({ kind, email, ip });
    },
    countAttempts: async (email, ip) => {
      await new Promise((r) => setTimeout(r, 1));
      const n = (k: Row["kind"], f: (r: Row) => boolean) => rows.filter((r) => r.kind === k && f(r)).length;
      return {
        emailStarts: n("start", (r) => r.email === email),
        ipStarts: ip ? n("start", (r) => r.ip === ip) : 0,
        emailVerifies: n("verify", (r) => r.email === email),
        ipVerifies: ip ? n("verify", (r) => r.ip === ip) : 0,
      };
    },
    sendOtp: async (email) => void calls.sent.push(email),
    verifyOtp: async () => {
      calls.verified++;
      return opts.otpOk ? { id: "m1", email: "will@example.com" } : null;
    },
  };
  return { deps, calls, rows };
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

test("limits count the current attempt: 3 sends per email, 20 per IP, 5 codes per email, 30 per IP", () => {
  const c = { emailStarts: 0, ipStarts: 0, emailVerifies: 0, ipVerifies: 0 };
  assert.equal(isThrottled({ ...c, emailStarts: 3, ipStarts: 20 }, "start"), false);
  assert.equal(isThrottled({ ...c, emailStarts: 4 }, "start"), true);
  assert.equal(isThrottled({ ...c, ipStarts: 21 }, "start"), true);
  assert.equal(isThrottled({ ...c, emailVerifies: 5, ipVerifies: 30 }, "verify"), false);
  assert.equal(isThrottled({ ...c, emailVerifies: 6 }, "verify"), true);
  assert.equal(isThrottled({ ...c, ipVerifies: 31 }, "verify"), true);
});

test("start does not send to non-members", async () => {
  const f = fakeDeps({ member: "none" });
  await startSignIn("stranger@example.com", "1.2.3.4", f.deps);
  assert.deepEqual(f.calls.sent, []);
});

test("start sends a code to an invited member", async () => {
  const f = fakeDeps();
  await startSignIn("will@example.com", "1.2.3.4", f.deps);
  assert.deepEqual(f.calls.sent, ["will@example.com"]);
});

test("a burst of simultaneous sign-in requests can't send more than 3 emails", async () => {
  const f = fakeDeps();
  await Promise.all(Array.from({ length: 10 }, () => startSignIn("will@example.com", "1.2.3.4", f.deps)));
  assert.ok(f.calls.sent.length <= 3, `sent ${f.calls.sent.length}`);
});

test("a burst of simultaneous code guesses gets at most 5 tries", async () => {
  const f = fakeDeps({ otpOk: false });
  await Promise.all(Array.from({ length: 20 }, () => verifySignIn("will@example.com", "000000", "1.2.3.4", f.deps)));
  assert.ok(f.calls.verified <= 5, `verified ${f.calls.verified}`);
});

test("codes for emails that aren't invited never reach Supabase", async () => {
  const f = fakeDeps({ member: "none", otpOk: true });
  assert.deepEqual(await verifySignIn("random@example.com", "123456", "1.2.3.4", f.deps), { error: "invalid" });
  assert.equal(f.calls.verified, 0);
});

test("one IP guessing across many emails is stopped after 30 tries", async () => {
  const f = fakeDeps({ member: "active", otpOk: false });
  for (let i = 0; i < 40; i++) await verifySignIn(`user${i}@example.com`, "000000", "6.6.6.6", f.deps);
  assert.equal(f.calls.verified, 30);
});

test("a locked email can't try codes", async () => {
  const rows: Row[] = Array.from({ length: 5 }, () => ({ kind: "verify" as const, email: "will@example.com", ip: "9.9.9.9" }));
  const f = fakeDeps({ otpOk: true, rows });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", "1.2.3.4", f.deps), { error: "locked" });
  assert.equal(f.calls.verified, 0);
});

test("a right code signs the member in", async () => {
  const f = fakeDeps({ otpOk: true });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", "1.2.3.4", f.deps), { memberId: "m1" });
});

test("a removed member can't sign in even with a right code", async () => {
  const f = fakeDeps({ member: "removed", otpOk: true });
  assert.deepEqual(await verifySignIn("will@example.com", "123456", "1.2.3.4", f.deps), { error: "invalid" });
  assert.equal(f.calls.verified, 0);
});
