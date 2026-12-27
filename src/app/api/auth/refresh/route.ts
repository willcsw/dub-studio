import { json } from "@/lib/api";
import { tokenFromRequest } from "@/lib/auth";
import { refreshSession } from "@/lib/refresh";

/** Bearer-only (iOS app): swap a valid session token for a fresh one. No cookie is set. */
export async function POST(request: Request) {
  const { db, must } = await import("@/lib/supabase");
  const res = await refreshSession(tokenFromRequest(request) ?? null, async (id) =>
    must(await db().from("dub_members").select("removed_at").eq("id", id).maybeSingle()) as {
      removed_at: string | null;
    } | null,
  );
  if ("error" in res) return json({ error: "Your session ended. Please sign in again." }, 401);
  return json({ token: res.token });
}
