import type { Session } from "@/lib/auth";
import { db, must } from "@/lib/supabase";

export type Member = { id: string; email: string; name: string; role: "admin" | "member"; created_at: string };

export const isAdmin = (s: Session) => s.role === "admin" && !!s.memberId;

export async function activeMembers(): Promise<Member[]> {
  return must(
    await db()
      .from("dub_members")
      .select("id, email, name, role, created_at")
      .is("removed_at", null)
      .order("created_at"),
  ) as Member[];
}

export type InviteDeps = {
  findMember(email: string): Promise<{ id: string; removed_at: string | null; deleted_at: string | null } | null>;
  /** The Auth user id for an email, creating the (confirmed) user if needed. */
  authUserId(email: string): Promise<string>;
  memberById(id: string): Promise<{ id: string; deleted_at: string | null } | null>;
  deleteAuthUser(id: string): Promise<void>;
  createAuthUser(email: string): Promise<string>;
  upsertMember(row: {
    id: string;
    email: string;
    name: string;
    role: "admin" | "member";
    invited_by: string | null;
    removed_at: null;
  }): Promise<Member>;
};

async function createAuthUser(email: string): Promise<string> {
  const created = await db().auth.admin.createUser({ email, email_confirm: true });
  if (!created.data.user) throw new Error(created.error?.message ?? "Could not create the sign-in account.");
  return created.data.user.id;
}

/** The Supabase auth user for an email, creating it (already confirmed) if needed. */
async function authUserId(email: string): Promise<string> {
  const admin = db().auth.admin;
  const created = await admin.createUser({ email, email_confirm: true });
  if (created.data.user) return created.data.user.id;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const found = data.users.find((u) => u.email?.toLowerCase() === email);
    if (found) return found.id;
    if (data.users.length < 200) break;
  }
  throw new Error(created.error?.message ?? "Could not create the sign-in account.");
}

const liveInviteDeps: InviteDeps = {
  findMember: async (email) =>
    must(
      await db().from("dub_members").select("id, removed_at, deleted_at").eq("email", email).maybeSingle(),
    ) as { id: string; removed_at: string | null; deleted_at: string | null } | null,
  authUserId,
  memberById: async (id) =>
    must(await db().from("dub_members").select("id, deleted_at").eq("id", id).maybeSingle()) as {
      id: string;
      deleted_at: string | null;
    } | null,
  deleteAuthUser: async (id) => {
    const { error } = await db().auth.admin.deleteUser(id);
    if (error && !/not.?found/i.test(error.message)) throw new Error(error.message);
  },
  createAuthUser,
  upsertMember: async (row) =>
    must(await db().from("dub_members").upsert(row).select("id, email, name, role, created_at").single()) as Member,
};

/**
 * Invite someone (or re-invite a removed member). Returns null if they're
 * already an active member. A deleted account's row is never reused, and an
 * Auth user left behind by a deletion that never finished is replaced.
 */
export async function inviteMember(
  opts: {
    email: string;
    name: string;
    role?: "admin" | "member";
    invitedBy: string | null;
  },
  deps: InviteDeps = liveInviteDeps,
): Promise<Member | null> {
  const existing = await deps.findMember(opts.email);
  if (existing && !existing.removed_at) return null;

  let id: string;
  if (existing && !existing.deleted_at) {
    id = existing.id;
  } else {
    id = await deps.authUserId(opts.email);
    const row = await deps.memberById(id);
    if (row?.deleted_at) {
      await deps.deleteAuthUser(id);
      id = await deps.createAuthUser(opts.email);
    }
  }
  return deps.upsertMember({
    id,
    email: opts.email,
    name: opts.name,
    role: opts.role ?? "member",
    invited_by: opts.invitedBy,
    removed_at: null,
  });
}
