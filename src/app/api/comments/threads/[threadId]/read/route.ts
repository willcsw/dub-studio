import { json, withSession } from "@/lib/api";
import { markRead } from "@/lib/comments";

type Ctx = { params: Promise<{ threadId: string }> };

/** The signed-in member has seen this thread (clears its unread dot). */
export const POST = withSession<Ctx>(async (_req, { params }, session) => {
  if (!session.memberId) return json({ ok: true });
  const { threadId } = await params;
  await markRead(threadId, session.memberId);
  return json({ ok: true });
});
