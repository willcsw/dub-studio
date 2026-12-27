/**
 * Comment notification emails. Comment actions queue an event on the
 * "dub-notify" topic (durable, retried); the consumer works out who to tell
 * and sends through Resend. At most DAILY_CAP emails per UTC day, because the
 * Resend account (free plan) is shared with another project.
 */
import { splitBody } from "@/lib/mentions";
import { isTestMode } from "@/lib/test-mode";

export const NOTIFY_TOPIC = "dub-notify";
export const DAILY_CAP = 60;
const SITE = "https://dub-studio-zeta.vercel.app";
const FROM = "Dub Studio <dub@mail.tokendockhq.com>";

export type NotifyKind = "thread" | "reply" | "resolve" | "reopen" | "mention";
export type NotifyEvent = {
  id: string;
  kind: NotifyKind;
  jobId: string;
  threadId: string;
  actorId: string;
  /** Members mentioned by this action (for "mention": only newly added ones). */
  mentions: string[];
  /** The comment this event is about, if any. */
  commentId?: string;
};

export function recipients(input: {
  kind: NotifyKind;
  actorId: string;
  mentions: string[];
  participants: string[];
  ownerId: string | null;
  active: Set<string>;
}): string[] {
  const set = new Set<string>(input.mentions);
  if (input.kind !== "mention") for (const p of input.participants) set.add(p);
  if (input.kind === "thread" && input.ownerId) set.add(input.ownerId);
  set.delete(input.actorId);
  return [...set].filter((id) => input.active.has(id));
}

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Comment body as plain text, mentions shown as @Name (the member's real name when known). */
export function plainBody(body: string, names?: Map<string, string>) {
  return splitBody(body)
    .map((p) => ("text" in p ? p.text : `@${names?.get(p.mention.id) ?? p.mention.name}`))
    .join("");
}

/** Comment body as escaped HTML text. */
export function renderBody(body: string, names?: Map<string, string>) {
  return escapeHtml(plainBody(body, names));
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

export function emailFor(
  e: NotifyEvent,
  ctx: {
    actorName: string;
    jobTitle: string;
    quote: string;
    body: string | null;
    recipientMentioned: boolean;
    /** Current member names, so a mention always shows who is really notified. */
    names?: Map<string, string>;
  },
) {
  const who = oneLine(ctx.actorName);
  const title = oneLine(ctx.jobTitle);
  const verb =
    ctx.recipientMentioned ? "mentioned you"
    : e.kind === "thread" ? "commented"
    : e.kind === "reply" ? "replied"
    : e.kind === "resolve" ? "resolved a comment"
    : e.kind === "reopen" ? "reopened a comment"
    : "mentioned you";
  const subject = oneLine(`${who} ${verb} on "${title}"`).slice(0, 200);
  const link = `${SITE}/studio/jobs/${encodeURIComponent(e.jobId)}?comment=${encodeURIComponent(e.threadId)}`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
<p style="margin:0 0 12px"><strong>${escapeHtml(who)}</strong> ${escapeHtml(verb)} on <strong>${escapeHtml(title)}</strong></p>
<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #facc15;background:#fefce8;color:#6b21a8">${escapeHtml(ctx.quote)}</blockquote>
${ctx.body ? `<p style="margin:0 0 20px;white-space:pre-wrap">${renderBody(ctx.body, ctx.names)}</p>` : ""}
<p style="margin:0 0 24px"><a href="${link}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Open comment</a></p>
<p style="color:#64748b;font-size:12px;margin:0">You get this because you're part of this discussion in Dub Studio.</p>
</div>`;
  const text = `${who} ${verb} on "${title}"\n\n"${ctx.quote}"\n\n${ctx.body ? plainBody(ctx.body, ctx.names) + "\n\n" : ""}Open comment: ${link}\n`;
  return { subject, html, text };
}

export async function enqueueNotify(e: Omit<NotifyEvent, "id">) {
  if (isTestMode()) {
    console.log(`[notify:test] ${e.kind} ${e.threadId}`);
    return;
  }
  try {
    const { send } = await import("@vercel/queue");
    const event: NotifyEvent = { ...e, id: crypto.randomUUID() };
    await send(NOTIFY_TOPIC, event, { region: "hnd1", idempotencyKey: event.id });
  } catch (err) {
    console.error("[notify] could not queue", err); // never blocks the comment
  }
}

/** Queue consumer: decide recipients and send, respecting the daily cap. */
export async function deliver(e: NotifyEvent) {
  const { db, must } = await import("@/lib/supabase");
  const thread = must(
    await db().from("dub_comment_threads").select("id, job_id, quote, original_quote").eq("id", e.threadId).maybeSingle(),
  ) as { id: string; job_id: string; quote: string; original_quote: string } | null;
  if (!thread) return;
  const job = must(await db().from("dub_jobs").select("title, owner_id").eq("id", thread.job_id).single()) as {
    title: string;
    owner_id: string | null;
  };
  const comments = must(
    await db().from("dub_comments").select("id, author_id, body").eq("thread_id", e.threadId).order("created_at"),
  ) as { id: string; author_id: string; body: string }[];
  const members = must(await db().from("dub_members").select("id, email, name").is("removed_at", null)) as {
    id: string;
    email: string;
    name: string;
  }[];
  const byId = new Map(members.map((m) => [m.id, m]));
  const to = recipients({
    kind: e.kind,
    actorId: e.actorId,
    mentions: e.mentions,
    participants: [...new Set(comments.map((c) => c.author_id))],
    ownerId: job.owner_id,
    active: new Set(byId.keys()),
  });
  if (!to.length) return;

  const body = e.commentId ? (comments.find((c) => c.id === e.commentId)?.body ?? null) : null;
  const actorName = byId.get(e.actorId)?.name ?? "Someone";
  const dayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").toISOString();

  const names = new Map(members.map((m) => [m.id, m.name]));
  for (const memberId of to) {
    // Claim the send first: the unique key stops a redelivered event from
    // emailing twice, and counting after claiming keeps the daily cap exact.
    const { error: claim } = await db().from("dub_email_log").insert({ event_id: e.id, to_member: memberId });
    if (claim) {
      if (claim.code === "23505") continue; // already sent for this event
      throw new Error(claim.message);
    }
    const { count } = await db().from("dub_email_log").select("id", { count: "exact", head: true }).gte("created_at", dayStart);
    if ((count ?? 0) > DAILY_CAP) {
      await db().from("dub_email_log").delete().eq("event_id", e.id).eq("to_member", memberId);
      console.warn(`[notify] daily cap ${DAILY_CAP} reached; skipping`);
      return;
    }
    const m = byId.get(memberId)!;
    const mail = emailFor(e, {
      actorName,
      jobTitle: job.title,
      quote: thread.quote || thread.original_quote,
      body,
      recipientMentioned: e.mentions.includes(memberId),
      names,
    });
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "content-type": "application/json",
        "idempotency-key": `${e.id}-${memberId}`,
      },
      body: JSON.stringify({ from: FROM, to: [m.email], subject: mail.subject, html: mail.html, text: mail.text }),
    });
    if (!res.ok) {
      await db().from("dub_email_log").delete().eq("event_id", e.id).eq("to_member", memberId); // let the retry send it
      throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
  }
}
