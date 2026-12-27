import { db, must } from "@/lib/supabase";

const FORMER = "Former member";

export type AccountMember = {
  id: string;
  email: string;
  role: "admin" | "member";
  removed_at: string | null;
  deleted_at: string | null;
};

export type AccountDeps = {
  member(id: string): Promise<AccountMember | null>;
  activeAdminCount(): Promise<number>;
  deleteAttempts(email: string): Promise<void>;
  anonymise(id: string): Promise<void>;
  renameJobsCreator(id: string): Promise<void>;
  rewriteMentions(id: string): Promise<void>;
  deleteAuthUser(id: string): Promise<void>;
};

/** `@[<any name>](member:<id>)` becomes `@[Former member](member:<id>)`; other members' tokens are untouched. */
export function rewriteMentions(body: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return body.replace(new RegExp(`@\\[[^\\]\\n]{1,60}\\]\\(member:${escaped}\\)`, "g"), `@[${FORMER}](member:${id})`);
}

/**
 * Delete an account. Every step is idempotent, and `anonymise` (which marks
 * the row removed) runs LAST: until it commits the member is still active, so
 * after a failure (thrown, HTTP 500) the same session can call again and
 * finish the job.
 */
export async function deleteAccount(memberId: string, deps: AccountDeps): Promise<"deleted" | "last_admin"> {
  const m = await deps.member(memberId);
  if (!m) throw new Error("Member not found.");
  if (m.role === "admin" && !m.removed_at && (await deps.activeAdminCount()) <= 1) return "last_admin";
  await deps.deleteAttempts(m.email);
  await deps.renameJobsCreator(memberId);
  await deps.rewriteMentions(memberId);
  await deps.deleteAuthUser(memberId);
  await deps.anonymise(memberId);
  return "deleted";
}

export const liveAccountDeps: AccountDeps = {
  member: async (id) =>
    must(
      await db().from("dub_members").select("id, email, role, removed_at, deleted_at").eq("id", id).maybeSingle(),
    ) as AccountMember | null,
  activeAdminCount: async () => {
    const { count, error } = await db()
      .from("dub_members")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin")
      .is("removed_at", null);
    if (error) throw new Error(error.message);
    return count ?? 0;
  },
  deleteAttempts: async (email) => {
    const { error } = await db().from("dub_auth_attempts").delete().eq("email", email);
    if (error) throw new Error(error.message);
  },
  anonymise: async (id) => {
    const now = new Date().toISOString();
    const { error } = await db()
      .from("dub_members")
      .update({ name: FORMER, email: `deleted-${id}@invalid`, removed_at: now, deleted_at: now })
      .eq("id", id);
    if (error) throw new Error(error.message);
  },
  renameJobsCreator: async (id) => {
    const { error } = await db().from("dub_jobs").update({ created_by: FORMER }).eq("owner_id", id);
    if (error) throw new Error(error.message);
  },
  rewriteMentions: async (id) => {
    const rows = must(
      await db().from("dub_comments").select("id, body").like("body", `%(member:${id})%`),
    ) as { id: string; body: string }[];
    for (const r of rows) {
      const body = rewriteMentions(r.body, id);
      if (body === r.body) continue;
      const { error } = await db().from("dub_comments").update({ body }).eq("id", r.id);
      if (error) throw new Error(error.message);
    }
  },
  deleteAuthUser: async (id) => {
    const { error } = await db().auth.admin.deleteUser(id);
    if (error && !/not.?found/i.test(error.message)) throw new Error(error.message);
  },
};
