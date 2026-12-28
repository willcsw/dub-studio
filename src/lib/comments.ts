/**
 * Comment threads on a job's transcript (Google-Docs style). Server only:
 * all access goes through the service-role client in API routes.
 */
import { anchorCovers, quoteOf, remapOffset, verifyAnchor, type Anchor } from "@/lib/anchors";
import type { Session } from "@/lib/auth";
import { mentionIds } from "@/lib/mentions";
import { enqueueNotify } from "@/lib/notify";
import { chunk, fetchAllPages } from "@/lib/pages";
import { db, must } from "@/lib/supabase";

export type Side = "source" | "target";

export type CommentDTO = {
  id: string;
  authorId: string;
  authorName: string;
  body: string;
  mentions: string[];
  createdAt: string;
  editedAt: string | null;
  isAi: boolean;
  /** The model that wrote an AI comment. */
  aiModel: string | null;
};

export const AI_AUTHOR_ID = "ai";
export const AI_AUTHOR_NAME = "PodBridge AI";

export type ThreadDTO = {
  id: string;
  side: Side;
  anchor: Anchor | null;
  quote: string;
  originalQuote: string;
  anchorLost: boolean;
  status: "open" | "resolved";
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  comments: CommentDTO[];
  unread: boolean;
  /** Ask AI: an answer is being written, or couldn't be. */
  aiStatus: "pending" | "failed" | null;
  aiRequestedAt: string | null;
};

type ThreadRow = {
  id: string;
  job_id: string;
  side: Side;
  start_segment_id: string | null;
  start_offset: number;
  end_segment_id: string | null;
  end_offset: number;
  quote: string;
  original_quote: string;
  anchor_lost: boolean;
  status: "open" | "resolved";
  resolved_by: string | null;
  resolved_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  ai_status: "pending" | "failed" | null;
  ai_requested_at: string | null;
};

export type CommentRow = {
  id: string;
  thread_id: string;
  author_id: string | null;
  is_ai: boolean;
  ai_model: string | null;
  body: string;
  mentions: string[];
  created_at: string;
  edited_at: string | null;
};

type SegText = { id: string; idx: number; source_text: string; draft_text: string | null; final_text: string | null };

const now = () => new Date().toISOString();

/** The text shown in a column for each line, in order. */
async function columnTexts(jobId: string, side: Side) {
  const segs = must(
    await db().from("dub_segments").select("id, idx, source_text, draft_text, final_text").eq("job_id", jobId).order("idx"),
  ) as SegText[];
  const texts = new Map<string, string>();
  for (const s of segs) {
    const t = side === "source" ? s.source_text : (s.final_text ?? s.draft_text);
    if (t !== null) texts.set(s.id, t);
  }
  return { texts, order: segs.map((s) => s.id) };
}

async function activeMemberIds(): Promise<Set<string>> {
  const rows = must(await db().from("dub_members").select("id").is("removed_at", null)) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

async function validMentions(body: string) {
  const active = await activeMemberIds();
  return mentionIds(body).filter((id) => active.has(id));
}

async function threadRow(threadId: string) {
  return must(await db().from("dub_comment_threads").select("*").eq("id", threadId).maybeSingle()) as ThreadRow | null;
}

/* ------------------------------------------------------------------ */
/* Reading                                                              */
/* ------------------------------------------------------------------ */

export function toCommentDTO(c: CommentRow, names: Map<string, string>): CommentDTO {
  return {
    id: c.id,
    authorId: c.is_ai ? AI_AUTHOR_ID : (c.author_id ?? ""),
    authorName: c.is_ai ? AI_AUTHOR_NAME : (c.author_id && names.get(c.author_id)) || "Former member",
    body: c.body,
    mentions: c.mentions,
    createdAt: c.created_at,
    editedAt: c.edited_at,
    isAi: c.is_ai,
    aiModel: c.ai_model,
  };
}

/** New comments since the member last read the thread. AI answers only count for whoever asked. */
export function isUnread(cs: CommentRow[], memberId: string, createdBy: string, seen: string | undefined): boolean {
  return cs.some(
    (c) => (c.is_ai ? createdBy === memberId : c.author_id !== memberId) && (!seen || c.created_at > seen),
  );
}

export async function listThreads(jobId: string, memberId: string | null): Promise<ThreadDTO[]> {
  const threads = await fetchAllPages(async (from, to) =>
    must(await db().from("dub_comment_threads").select("*").eq("job_id", jobId).order("created_at").order("id").range(from, to)) as ThreadRow[],
  );
  if (!threads.length) return [];
  const ids = threads.map((t) => t.id);
  // Chunked and paged: long .in() lists overflow the URL, and Supabase
  // returns at most 1000 rows per request.
  const [comments, members, reads] = await Promise.all([
    Promise.all(
      chunk(ids, 100).map((part) =>
        fetchAllPages(async (from, to) =>
          must(await db().from("dub_comments").select("*").in("thread_id", part).order("created_at").order("id").range(from, to)) as CommentRow[],
        ),
      ),
    ).then((parts) => parts.flat().sort((a, b) => a.created_at.localeCompare(b.created_at))),
    db().from("dub_members").select("id, name"),
    memberId
      ? Promise.all(
          chunk(ids, 100).map(async (part) =>
            must(await db().from("dub_thread_reads").select("thread_id, read_at").eq("member_id", memberId).in("thread_id", part)) as {
              thread_id: string;
              read_at: string;
            }[],
          ),
        ).then((parts) => parts.flat())
      : Promise.resolve([]),
  ]);
  const names = new Map((must(members) as { id: string; name: string }[]).map((m) => [m.id, m.name]));
  const readAt = new Map(reads.map((r) => [r.thread_id, r.read_at]));
  const byThread = new Map<string, CommentRow[]>();
  for (const c of comments) {
    byThread.set(c.thread_id, [...(byThread.get(c.thread_id) ?? []), c]);
  }

  return threads.map((t) => {
    const cs = byThread.get(t.id) ?? [];
    const seen = readAt.get(t.id);
    const unread = !!memberId && isUnread(cs, memberId, t.created_by, seen);
    return {
      id: t.id,
      side: t.side,
      anchor:
        t.anchor_lost || !t.start_segment_id || !t.end_segment_id
          ? null
          : { startSeg: t.start_segment_id, startOffset: t.start_offset, endSeg: t.end_segment_id, endOffset: t.end_offset },
      quote: t.quote,
      originalQuote: t.original_quote,
      anchorLost: t.anchor_lost,
      status: t.status,
      resolvedBy: t.resolved_by,
      resolvedAt: t.resolved_at,
      createdBy: t.created_by,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      unread,
      comments: cs.map((c) => toCommentDTO(c, names)),
      aiStatus: t.ai_status,
      aiRequestedAt: t.ai_requested_at,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Writing                                                              */
/* ------------------------------------------------------------------ */

/** `notify: false` skips emails unless the comment @mentions someone; `extra` adds thread columns. */
export type WriteOpts = { notify?: boolean; extra?: Record<string, unknown> };

export async function createThread(
  jobId: string,
  actor: Session & { memberId: string },
  input: { side: Side; anchor: Anchor; quote: string; body: string },
  opts: WriteOpts = {},
): Promise<{ id: string } | "stale"> {
  const { texts, order } = await columnTexts(jobId, input.side);
  const anchor = verifyAnchor(texts, order, input.anchor, input.quote);
  const quote = anchor && quoteOf(texts, order, anchor);
  if (!anchor || !quote) return "stale";

  const thread = must(
    await db()
      .from("dub_comment_threads")
      .insert({
        job_id: jobId,
        side: input.side,
        start_segment_id: anchor.startSeg,
        start_offset: anchor.startOffset,
        end_segment_id: anchor.endSeg,
        end_offset: anchor.endOffset,
        quote,
        original_quote: quote,
        created_by: actor.memberId,
        ...opts.extra,
      })
      .select("id")
      .single(),
  ) as { id: string };
  const mentions = await validMentions(input.body);
  const comment = must(
    await db()
      .from("dub_comments")
      .insert({ thread_id: thread.id, author_id: actor.memberId, body: input.body, mentions })
      .select("id")
      .single(),
  ) as { id: string };
  await markRead(thread.id, actor.memberId);
  if (opts.notify !== false || mentions.length) {
    await enqueueNotify({ kind: opts.notify === false ? "mention" : "thread", jobId, threadId: thread.id, actorId: actor.memberId, mentions, commentId: comment.id });
  }
  return thread;
}

export async function addReply(threadId: string, actor: Session & { memberId: string }, body: string, opts: WriteOpts = {}) {
  const t = await threadRow(threadId);
  if (!t) return null;
  const mentions = await validMentions(body);
  const comment = must(
    await db().from("dub_comments").insert({ thread_id: threadId, author_id: actor.memberId, body, mentions }).select("id").single(),
  ) as { id: string };
  must(await db().from("dub_comment_threads").update({ updated_at: now() }).eq("id", threadId));
  await markRead(threadId, actor.memberId);
  if (opts.notify !== false || mentions.length) {
    await enqueueNotify({ kind: opts.notify === false ? "mention" : "reply", jobId: t.job_id, threadId, actorId: actor.memberId, mentions, commentId: comment.id });
  }
  return comment;
}

type Permission = "ok" | "not_found" | "forbidden";

export async function editComment(commentId: string, actor: Session & { memberId: string }, body: string): Promise<Permission> {
  const c = must(await db().from("dub_comments").select("*").eq("id", commentId).maybeSingle()) as CommentRow | null;
  if (!c) return "not_found";
  if (c.author_id !== actor.memberId) return "forbidden";
  const mentions = await validMentions(body);
  must(await db().from("dub_comments").update({ body, mentions, edited_at: now() }).eq("id", commentId));
  must(await db().from("dub_comment_threads").update({ updated_at: now() }).eq("id", c.thread_id));
  const added = mentions.filter((m) => !c.mentions.includes(m));
  const t = await threadRow(c.thread_id);
  if (added.length && t) {
    await enqueueNotify({ kind: "mention", jobId: t.job_id, threadId: t.id, actorId: actor.memberId, mentions: added, commentId });
  }
  return "ok";
}

/** Deleting the first comment deletes the whole thread (like Google Docs). */
export async function deleteComment(commentId: string, actor: Session & { memberId: string }): Promise<Permission> {
  const c = must(await db().from("dub_comments").select("*").eq("id", commentId).maybeSingle()) as CommentRow | null;
  if (!c) return "not_found";
  // AI answers: whoever started the thread (or an admin) may delete them.
  const owner = c.is_ai ? (await threadRow(c.thread_id))?.created_by : c.author_id;
  if (owner !== actor.memberId && actor.role !== "admin") return "forbidden";
  const first = must(
    await db().from("dub_comments").select("id").eq("thread_id", c.thread_id).order("created_at").limit(1).single(),
  ) as { id: string };
  if (first.id === c.id) must(await db().from("dub_comment_threads").delete().eq("id", c.thread_id));
  else {
    must(await db().from("dub_comments").delete().eq("id", commentId));
    must(await db().from("dub_comment_threads").update({ updated_at: now() }).eq("id", c.thread_id));
  }
  return "ok";
}

export async function setThreadStatus(threadId: string, actor: Session & { memberId: string }, status: "open" | "resolved") {
  const t = await threadRow(threadId);
  if (!t) return false;
  if (t.status === status) return true;
  must(
    await db()
      .from("dub_comment_threads")
      .update({
        status,
        resolved_by: status === "resolved" ? actor.memberId : null,
        resolved_at: status === "resolved" ? now() : null,
        updated_at: now(),
      })
      .eq("id", threadId),
  );
  await enqueueNotify({ kind: status === "resolved" ? "resolve" : "reopen", jobId: t.job_id, threadId, actorId: actor.memberId, mentions: [] });
  return true;
}

export async function markRead(threadId: string, memberId: string) {
  must(await db().from("dub_thread_reads").upsert({ member_id: memberId, thread_id: threadId, read_at: now() }));
}

/** The job a thread or comment belongs to (for permission-free routing checks). */
export async function threadJob(threadId: string) {
  return (await threadRow(threadId))?.job_id ?? null;
}

/* ------------------------------------------------------------------ */
/* Keeping anchors on the right words                                   */
/* ------------------------------------------------------------------ */

/**
 * A line's translation changed from oldText to newText (already saved): move
 * every translation-side highlight touching that line, like Google Docs.
 */
export async function remapSegment(segmentId: string, oldText: string | null, newText: string | null) {
  if ((oldText ?? "") === (newText ?? "")) return;
  const seg = must(await db().from("dub_segments").select("job_id").eq("id", segmentId).maybeSingle()) as { job_id: string } | null;
  if (!seg) return;
  const candidates = must(
    await db().from("dub_comment_threads").select("*").eq("job_id", seg.job_id).eq("side", "target").eq("anchor_lost", false),
  ) as ThreadRow[];
  if (!candidates.length) return;
  const { texts, order } = await columnTexts(seg.job_id, "target");
  const old = oldText ?? "";
  const next = newText ?? "";

  for (const t of candidates) {
    if (!t.start_segment_id || !t.end_segment_id) continue;
    const anchor: Anchor = { startSeg: t.start_segment_id, startOffset: t.start_offset, endSeg: t.end_segment_id, endOffset: t.end_offset };
    // Lines in the middle of a multi-line highlight only change its quote.
    if (!anchorCovers(order, anchor, segmentId)) continue;
    if (t.start_segment_id === segmentId) anchor.startOffset = remapOffset(old, next, t.start_offset, "start");
    if (t.end_segment_id === segmentId) anchor.endOffset = remapOffset(old, next, t.end_offset, "end");
    const quote = quoteOf(texts, order, anchor);
    const lost = !quote || !quote.replace(/\n/g, "").trim();
    must(
      await db()
        .from("dub_comment_threads")
        .update(
          lost
            ? { anchor_lost: true, updated_at: now() }
            : { start_offset: anchor.startOffset, end_offset: anchor.endOffset, quote, updated_at: now() },
        )
        .eq("id", t.id),
    );
  }
}

/** Mark highlights as lost when a redo replaces the text they were on. */
export async function markJobAnchorsLost(jobId: string, side?: Side) {
  let q = db().from("dub_comment_threads").update({ anchor_lost: true, updated_at: now() }).eq("job_id", jobId).eq("anchor_lost", false);
  if (side) q = q.eq("side", side);
  must(await q);
}
