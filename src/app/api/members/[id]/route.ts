import { json, withSession } from "@/lib/api";
import { isAdmin } from "@/lib/members";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** Remove someone (admins only). They're signed out on their next request. */
export const DELETE = withSession<Ctx>(async (_req, { params }, session) => {
  if (!isAdmin(session)) return json({ error: "Only admins can remove people." }, 403);
  const { id } = await params;
  if (id === session.memberId) return json({ error: "You can't remove yourself." }, 400);
  const rows = must(
    await db()
      .from("dub_members")
      .update({ removed_at: new Date().toISOString() })
      .eq("id", id)
      .is("removed_at", null)
      .select("id"),
  ) as unknown[];
  if (!rows.length) return json({ error: "Not found" }, 404);
  return json({ ok: true });
});
