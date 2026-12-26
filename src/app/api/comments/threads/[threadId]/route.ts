import { json, readJson, withSession } from "@/lib/api";
import { SIGN_IN_TO_COMMENT, member } from "@/lib/comment-input";
import { setThreadStatus } from "@/lib/comments";

type Ctx = { params: Promise<{ threadId: string }> };

/** Resolve or reopen: { status: "resolved" | "open" }. */
export const PATCH = withSession<Ctx>(async (request, { params }, session) => {
  const actor = member(session);
  if (!actor) return json({ error: SIGN_IN_TO_COMMENT }, 403);
  const { threadId } = await params;
  const body = await readJson(request);
  if (body.status !== "resolved" && body.status !== "open") return json({ error: "Invalid status." }, 400);
  if (!(await setThreadStatus(threadId, actor, body.status))) return json({ error: "Not found" }, 404);
  return json({ ok: true });
});
