"use client";

import { useEffect, useState } from "react";
import { parseAiMarkdown } from "@/lib/ai-markdown";
import { aiState } from "@/lib/ask-ai-shared";
import type { CommentDTO, ThreadDTO } from "@/lib/comments";
import { splitBody } from "@/lib/mentions";
import { modelLabel } from "@/lib/models";
import { Composer } from "./Composer";
import { ago } from "./time";
import type { Me, MemberLite } from "./useComments";

/** Comment text with mention chips; a chip shows the member's real name, not the name typed in the token. */
function Body({ body, names }: { body: string; names: Map<string, string> }) {
  return (
    <p className="text-sm whitespace-pre-wrap text-slate-800">
      {splitBody(body).map((p, i) =>
        "text" in p ? (
          <span key={i}>{p.text}</span>
        ) : (
          <span key={i} className="rounded bg-indigo-50 px-1 font-medium text-indigo-700">@{names.get(p.mention.id) ?? p.mention.name}</span>
        ),
      )}
    </p>
  );
}

/** An AI answer: paragraphs, bullets and bold, rendered as text (never HTML). */
function AiBody({ body }: { body: string }) {
  const blocks = parseAiMarkdown(body);
  const parts = (b: (typeof blocks)[number]) => b.parts.map((p, i) => (p.bold ? <strong key={i}>{p.text}</strong> : <span key={i}>{p.text}</span>));
  const out: React.ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].type === "li") {
      const items = [];
      for (; i < blocks.length && blocks[i].type === "li"; i++) items.push(<li key={i}>{parts(blocks[i])}</li>);
      i--;
      out.push(<ul key={`u${i}`} className="list-disc space-y-0.5 pl-5">{items}</ul>);
    } else out.push(<p key={i} className="whitespace-pre-wrap">{parts(blocks[i])}</p>);
  }
  return <div className="space-y-1.5 text-sm text-slate-800">{out}</div>;
}

export type ThreadActions = {
  reply(threadId: string, body: string): Promise<boolean>;
  setStatus(threadId: string, status: "open" | "resolved"): Promise<void>;
  edit(commentId: string, body: string): Promise<boolean>;
  remove(comment: CommentDTO, isFirst: boolean): Promise<void>;
  copyLink(threadId: string): void;
  /** Ask AI in this thread: a follow-up question, or (no question) retry the last one. */
  askAi(threadId: string, question?: string): Promise<boolean>;
};

/** One discussion: the quoted text, its comments, and reply / resolve. */
export function ThreadCard(props: {
  thread: ThreadDTO;
  me: Me | null;
  members: MemberLite[];
  focused: boolean;
  onFocus(): void;
  actions: ThreadActions;
  showQuote?: boolean;
}) {
  const { thread: t, me, focused, actions } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const canComment = !!me?.memberId;
  const names = new Map(props.members.map((m) => [m.id, m.name]));
  // A clock that ticks only while an answer is pending, so "thinking" turns into "failed" after 120 s.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (t.aiStatus !== "pending") return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [t.aiStatus, t.aiRequestedAt]);
  const ai = aiState(t, Math.max(now, t.aiRequestedAt ? Date.parse(t.aiRequestedAt) : 0));
  const hasAi = t.comments.some((c) => c.isAi) || t.aiStatus !== null;

  return (
    <div
      data-thread-card={t.id}
      onClick={props.onFocus}
      className={`rounded-xl bg-white p-3 text-left transition-shadow ${focused ? "shadow-lg ring-2 ring-indigo-400" : "shadow-sm ring-1 ring-slate-200 hover:shadow"}`}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        {props.showQuote || t.anchorLost ? (
          <p className="min-w-0 text-xs text-slate-500">
            {t.anchorLost && <span className="block font-medium text-amber-700">The text this comment was on has changed.</span>}
            <span className="line-clamp-2 border-l-2 border-yellow-400 pl-2">{t.anchorLost ? t.originalQuote : t.quote}</span>
          </p>
        ) : (
          <span />
        )}
        <div className="relative flex shrink-0 items-center gap-1">
          {t.unread && <span className="h-2 w-2 rounded-full bg-indigo-600" title="New" />}
          {canComment && (
            <button
              title={t.status === "open" ? "Resolve" : "Reopen"}
              className="rounded px-1.5 py-0.5 text-sm text-slate-500 hover:bg-slate-100 hover:text-green-700"
              onClick={(e) => (e.stopPropagation(), void actions.setStatus(t.id, t.status === "open" ? "resolved" : "open"))}
            >
              {t.status === "open" ? "✓" : "Reopen"}
            </button>
          )}
          <button
            title="More"
            className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100"
            onClick={(e) => (e.stopPropagation(), setMenu((m) => !m))}
          >
            ⋮
          </button>
          {menu && (
            <div className="absolute top-full right-0 z-30 mt-1 w-40 rounded-lg bg-white py-1 text-sm shadow-lg ring-1 ring-slate-200">
              <button
                className="block w-full px-3 py-1.5 text-left hover:bg-slate-50"
                onClick={(e) => (e.stopPropagation(), setMenu(false), actions.copyLink(t.id))}
              >
                Copy link to comment
              </button>
            </div>
          )}
        </div>
      </div>

      <ol className="space-y-3">
        {t.comments.map((c, i) => {
          const mine = !c.isAi && me?.memberId === c.authorId;
          // Whoever asked may delete the AI's answers.
          const canDelete = mine || me?.role === "admin" || (c.isAi && me?.memberId === t.createdBy);
          return (
            <li key={c.id} className="group/c">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm">
                  <span className="font-semibold">{c.authorName}</span>{" "}
                  {c.isAi && (
                    <span title={c.aiModel ? `Answered by ${modelLabel(c.aiModel)}` : undefined} className="mr-1 rounded bg-indigo-50 px-1 text-xs font-semibold text-indigo-700">AI</span>
                  )}
                  <span className="text-xs text-slate-500">
                    {ago(c.createdAt)}
                    {c.editedAt ? " (edited)" : ""}
                  </span>
                </p>
                {(mine || canDelete) && editing !== c.id && (
                  <span className="flex gap-2 text-xs text-slate-400 opacity-0 group-hover/c:opacity-100 focus-within:opacity-100">
                    {mine && (
                      <button className="hover:text-slate-700" onClick={(e) => (e.stopPropagation(), setEditing(c.id))}>Edit</button>
                    )}
                    {canDelete && (
                      <button className="hover:text-red-700" onClick={(e) => (e.stopPropagation(), void actions.remove(c, i === 0))}>Delete</button>
                    )}
                  </span>
                )}
              </div>
              {editing === c.id ? (
                <Composer
                  members={props.members}
                  initial={c.body}
                  placeholder="Edit comment"
                  submitLabel="Save"
                  autoFocus
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body) => {
                    const ok = await actions.edit(c.id, body);
                    if (ok) setEditing(null);
                    return ok;
                  }}
                />
              ) : c.isAi ? (
                <AiBody body={c.body} />
              ) : (
                <Body body={c.body} names={names} />
              )}
            </li>
          );
        })}
      </ol>

      {ai === "thinking" && <p className="mt-2 animate-pulse text-sm text-indigo-700">PodBridge AI is thinking…</p>}
      {ai === "failed" && (
        <p className="mt-2 text-sm text-red-700">
          PodBridge AI couldn&apos;t answer.{" "}
          {canComment && (
            <button
              disabled={retrying}
              className="font-semibold underline disabled:opacity-50"
              onClick={async (e) => {
                e.stopPropagation();
                setRetrying(true);
                await actions.askAi(t.id);
                setRetrying(false);
              }}
            >
              Try again
            </button>
          )}
        </p>
      )}

      {t.status === "resolved" && t.resolvedAt && <p className="mt-2 text-xs text-green-700">Resolved {ago(t.resolvedAt)}</p>}

      {focused && canComment && t.status === "open" && (
        <div className="mt-3">
          <Composer
            members={props.members}
            placeholder={hasAi ? "Reply, or ask AI a follow-up" : "Reply or add others with @"}
            submitLabel="Reply"
            secondary={hasAi && ai !== "thinking" ? { label: "Ask AI", onSubmit: (b) => actions.askAi(t.id, b) } : undefined}
            onSubmit={(b) => actions.reply(t.id, b)}
          />
        </div>
      )}
    </div>
  );
}
