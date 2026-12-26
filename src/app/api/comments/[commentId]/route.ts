import { json, readJson, withSession } from "@/lib/api";
import { SIGN_IN_TO_COMMENT, cleanBody, member } from "@/lib/comment-input";
import { deleteComment, editComment } from "@/lib/comments";

type Ctx = { params: Promise<{ commentId: string }> };

const statusFor = { not_found: 404, forbidden: 403 } as const;

export const PATCH = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { commentId } = await params;
  const text = cleanBody((await readJson(request)).body);
  if (!text) return json({ error: "Write something first." }, 400);
  const r = await editComment(commentId, actor, text);
  if (r !== "ok") return json({ error: r === "forbidden" ? "You can only edit your own comments." : "Not found" }, statusFor[r]);
  return json({ ok: true });
});

export const DELETE = withSession<Ctx>(async (_req, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { commentId } = await params;
  const r = await deleteComment(commentId, actor);
  if (r !== "ok") return json({ error: r === "forbidden" ? "You can only delete your own comments." : "Not found" }, statusFor[r]);
  return json({ ok: true });
});
