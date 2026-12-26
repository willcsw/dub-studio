import { json, readJson, withSession } from "@/lib/api";
import { SIGN_IN_TO_COMMENT, cleanBody, member } from "@/lib/comment-input";
import { addReply } from "@/lib/comments";

type Ctx = { params: Promise<{ threadId: string }> };

export const POST = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { threadId } = await params;
  const text = cleanBody((await readJson(request)).body);
  if (!text) return json({ error: "Write something first." }, 400);
  const reply = await addReply(threadId, actor, text);
  if (!reply) return json({ error: "Not found" }, 404);
  return json({ id: reply.id });
});
