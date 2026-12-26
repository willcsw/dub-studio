import { json, readJson, withSession } from "@/lib/api";
import { SIGN_IN_TO_COMMENT, cleanBody, member, parseAnchor } from "@/lib/comment-input";
import { createThread, listThreads } from "@/lib/comments";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** All comment threads on a job (the page polls this every few seconds). */
export const GET = withSession<Ctx>(async (_req, { params }, session) => {
  const { id } = await params;
  return json({ threads: await listThreads(id, session.memberId) });
});

/** Start a new thread on selected text. */
export const POST = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { id } = await params;
  const body = await readJson(request);
  const text = cleanBody(body.body);
  const anchor = parseAnchor(body.anchor);
  const side = body.side === "source" || body.side === "target" ? body.side : null;
  const quote = typeof body.quote === "string" ? body.quote.slice(0, 20_000) : "";
  if (!text || !anchor || !side || !quote) return json({ error: "Invalid comment." }, 400);
  const job = must(await db().from("dub_jobs").select("id").eq("id", id).maybeSingle());
  if (!job) return json({ error: "Not found" }, 404);
  const created = await createThread(id, actor, { side, anchor, quote, body: text });
  if (created === "stale") return json({ error: "The text changed, select again." }, 409);
  return json({ id: created.id });
});
