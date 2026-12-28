import { after } from "next/server";
import { json, readJson, withSession } from "@/lib/api";
import { MAX_QUESTION_CHARS, answerThread, claimThread, reserveAsk } from "@/lib/ask-ai";
import { SIGN_IN_TO_COMMENT, member } from "@/lib/comment-input";
import { addReply } from "@/lib/comments";
import { db, must } from "@/lib/supabase";

export const maxDuration = 60;

type Ctx = { params: Promise<{ threadId: string }> };

/** Ask AI again in a thread: { question } adds a follow-up; { retry: true } re-answers the last question. */
export const POST = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { threadId } = await params;
  const body = await readJson(request);
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question && body.retry !== true) return json({ error: "Invalid question." }, 400);
  if (question.length > MAX_QUESTION_CHARS) return json({ error: `Questions can be up to ${MAX_QUESTION_CHARS} characters.` }, 400);
  const exists = must(await db().from("dub_comment_threads").select("id").eq("id", threadId).maybeSingle());
  if (!exists) return json({ error: "Not found" }, 404);

  const claimedAt = await claimThread(threadId, !question);
  if (!claimedAt) return json({ error: question ? "PodBridge AI is still answering." : "Nothing to retry." }, 409);
  const reserved = await reserveAsk(actor.memberId, threadId);
  if ("error" in reserved) {
    must(await db().from("dub_comment_threads").update({ ai_status: "failed" }).eq("id", threadId).eq("ai_requested_at", claimedAt));
    return json({ error: reserved.error }, 429);
  }
  if (question) await addReply(threadId, actor, question, { notify: false });
  after(() => answerThread(threadId, claimedAt));
  return json({ ok: true });
});
