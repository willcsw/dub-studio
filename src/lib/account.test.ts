import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteAccount, rewriteMentions, type AccountDeps } from "./account";
import { inviteMember, type InviteDeps } from "./members";

type M = { id: string; email: string; role: "admin" | "member"; removed_at: string | null; deleted_at: string | null };

function fake(opts: { member?: Partial<M>; admins?: number; failAuthOnce?: boolean } = {}) {
  const calls: string[] = [];
  let failAuth = !!opts.failAuthOnce;
  const m: M = { id: "m1", email: "lena@example.com", role: "member", removed_at: null, deleted_at: null, ...opts.member };
  const deps: AccountDeps = {
    member: async () => m,
    activeAdminCount: async () => opts.admins ?? 2,
    deleteAttempts: async (email) => void calls.push(`deleteAttempts:${email}`),
    anonymise: async () => void calls.push("anonymise"),
    renameJobsCreator: async () => void calls.push("renameJobsCreator"),
    rewriteMentions: async () => void calls.push("rewriteMentions"),
    deleteAuthUser: async () => {
      calls.push("deleteAuthUser");
      if (failAuth) {
        failAuth = false;
        throw new Error("auth down");
      }
    },
  };
  return { deps, calls };
}

test("deletes in the specified order, using the original email", async () => {
  const { deps, calls } = fake();
  assert.equal(await deleteAccount("m1", deps), "deleted");
  assert.deepEqual(calls, [
    "deleteAttempts:lena@example.com",
    "renameJobsCreator",
    "rewriteMentions",
    "deleteAuthUser",
    "anonymise",
  ]);
});

test("the only active admin cannot delete, and nothing is written", async () => {
  const { deps, calls } = fake({ member: { role: "admin" }, admins: 1 });
  assert.equal(await deleteAccount("m1", deps), "last_admin");
  assert.deepEqual(calls, []);
});

test("an admin may delete when another admin is active", async () => {
  const { deps } = fake({ member: { role: "admin" }, admins: 2 });
  assert.equal(await deleteAccount("m1", deps), "deleted");
});

test("a removed admin doesn't count as active", async () => {
  const { deps } = fake({ member: { role: "admin", removed_at: "2026-01-01" }, admins: 1 });
  assert.equal(await deleteAccount("m1", deps), "deleted");
});

test("a failing step rejects, and calling again completes", async () => {
  const { deps, calls } = fake({ failAuthOnce: true });
  await assert.rejects(deleteAccount("m1", deps), /auth down/);
  assert.equal(await deleteAccount("m1", deps), "deleted");
  assert.equal(calls.filter((c) => c === "deleteAuthUser").length, 2);
});

test("a failure before anonymise leaves the member active; the retry anonymises", async () => {
  const { deps, calls } = fake({ failAuthOnce: true });
  await assert.rejects(deleteAccount("m1", deps), /auth down/);
  assert.equal(calls.includes("anonymise"), false);
  assert.equal(await deleteAccount("m1", deps), "deleted");
  assert.equal(calls.filter((c) => c === "anonymise").length, 1);
});

test("unknown member throws", async () => {
  const { deps } = fake();
  deps.member = async () => null;
  await assert.rejects(deleteAccount("nope", deps));
});

test("rewriteMentions only touches tokens for that member", () => {
  assert.equal(
    rewriteMentions("hi @[Lena K](member:abc) and @[Bo](member:xyz)", "abc"),
    "hi @[Former member](member:abc) and @[Bo](member:xyz)",
  );
  assert.equal(rewriteMentions("@[A](member:abc) @[B](member:abc)", "abc"), "@[Former member](member:abc) @[Former member](member:abc)");
  assert.equal(rewriteMentions("no mention", "abc"), "no mention");
});

test("invite guard: an Auth user whose row is deleted is replaced, the old row untouched", async () => {
  const log: string[] = [];
  const deps: InviteDeps = {
    findMember: async () => null,
    authUserId: async () => "old-id",
    memberById: async (id) => (id === "old-id" ? { id, deleted_at: "2026-01-01" } : null),
    deleteAuthUser: async (id) => void log.push(`delete:${id}`),
    createAuthUser: async () => "new-id",
    upsertMember: async (row) => {
      log.push(`upsert:${row.id}`);
      return { id: row.id, email: row.email, name: row.name, role: row.role, created_at: "now" };
    },
  };
  const m = await inviteMember({ email: "a@b.co", name: "A", invitedBy: null }, deps);
  assert.equal(m?.id, "new-id");
  assert.deepEqual(log, ["delete:old-id", "upsert:new-id"]);
});

test("invite: a live Auth user is reused; a deleted row is never reused", async () => {
  const log: string[] = [];
  const base: InviteDeps = {
    findMember: async () => ({ id: "dead", removed_at: "x", deleted_at: "x" }),
    authUserId: async () => "auth-1",
    memberById: async () => null,
    deleteAuthUser: async (id) => void log.push(`delete:${id}`),
    createAuthUser: async () => "new-id",
    upsertMember: async (row) => ({ id: row.id, email: row.email, name: row.name, role: row.role, created_at: "now" }),
  };
  assert.equal((await inviteMember({ email: "a@b.co", name: "A", invitedBy: null }, base))?.id, "auth-1");
  assert.deepEqual(log, []);
  // removed (not deleted) member keeps their id
  const removed: InviteDeps = { ...base, findMember: async () => ({ id: "r1", removed_at: "x", deleted_at: null }) };
  assert.equal((await inviteMember({ email: "a@b.co", name: "A", invitedBy: null }, removed))?.id, "r1");
});
