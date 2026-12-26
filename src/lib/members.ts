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

/**
 * Invite someone (or re-invite a removed member). Returns null if they're
 * already an active member.
 */
export async function inviteMember(opts: {
  email: string;
  name: string;
  role?: "admin" | "member";
  invitedBy: string | null;
}): Promise<Member | null> {
  const existing = must(
    await db().from("dub_members").select("id, removed_at").eq("email", opts.email).maybeSingle(),
  ) as { id: string; removed_at: string | null } | null;
  if (existing && !existing.removed_at) return null;

  const id = existing?.id ?? (await authUserId(opts.email));
  const row = {
    id,
    email: opts.email,
    name: opts.name,
    role: opts.role ?? "member",
    invited_by: opts.invitedBy,
    removed_at: null,
  };
  return must(
    await db().from("dub_members").upsert(row).select("id, email, name, role, created_at").single(),
  ) as Member;
}
