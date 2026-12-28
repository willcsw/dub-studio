import { after } from "next/server";
import { json, readJson, withSession } from "@/lib/api";
import { MAX_QUESTION_CHARS, MAX_QUOTE_CHARS, answerThread, linkAsk, releaseAsk, reserveAsk } from "@/lib/ask-ai";
import { SIGN_IN_TO_COMMENT, member, parseAnchor } from "@/lib/comment-input";
import { createThread } from "@/lib/comments";
import { db, must } from "@/lib/supabase";

export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };

/** Ask AI about selected text: starts a thread with the question; the answer follows as a comment. */
export const POST = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { id } = await params;
  const body = await readJson(request);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const quote = typeof body.quote === "string" ? body.quote : "";
  const anchor = parseAnchor(body.anchor);
  const side = body.side === "source" || body.side === "target" ? body.side : null;
  if (!question || !anchor || !side || !quote) return json({ error: "Invalid question." }, 400);
  if (question.length > MAX_QUESTION_CHARS) return json({ error: `Questions can be up to ${MAX_QUESTION_CHARS} characters.` }, 400);
  if (quote.length > MAX_QUOTE_CHARS) return json({ error: `Select up to ${MAX_QUOTE_CHARS} characters to ask about.` }, 400);
  const job = must(await db().from("dub_jobs").select("id").eq("id", id).maybeSingle());
  if (!job) return json({ error: "Not found" }, 404);

  const reserved = await reserveAsk(actor.memberId, null);
  if ("error" in reserved) return json({ error: reserved.error }, 429);
  const claimedAt = new Date().toISOString();
  // No emails for questions to the AI (only for people it @mentions).
  let created: Awaited<ReturnType<typeof createThread>>;
  try {
    created = await createThread(id, actor, { side, anchor, quote, body: question }, {
      notify: false,
      extra: { ai_status: "pending", ai_requested_at: claimedAt },
    });
  } catch (err) {
    await releaseAsk(reserved.id);
    throw err;
  }
  if (created === "stale") {
    await releaseAsk(reserved.id);
    return json({ error: "The text changed, select again." }, 409);
  }
  const threadId = created.id;
  await linkAsk(reserved.id, threadId);
  after(() => answerThread(threadId, claimedAt, reserved.id));
  return json({ id: created.id });
});
