"use client";

import { useState } from "react";
import type { ThreadDTO } from "@/lib/comments";
import { ThreadCard, type ThreadActions } from "./ThreadCard";
import type { Me, MemberLite } from "./useComments";

type Tab = "open" | "resolved" | "all" | "mine";

/** Every thread of the job, including resolved and "text has changed" ones. */
export function CommentsPanel(props: {
  threads: ThreadDTO[];
  me: Me | null;
  members: MemberLite[];
  focusedId: string | null;
  onFocus(t: ThreadDTO): void;
  onClose(): void;
  actions: ThreadActions;
}) {
  const [tab, setTab] = useState<Tab>("open");
  const me = props.me?.memberId;
  const shown = props.threads
    .filter((t) =>
      tab === "open" ? t.status === "open"
      : tab === "resolved" ? t.status === "resolved"
      : tab === "mine" ? !!me && t.comments.some((c) => c.mentions.includes(me))
      : true,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col bg-slate-50 shadow-2xl ring-1 ring-slate-200">
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
        <h2 className="font-semibold">Comments</h2>
        <button className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100" onClick={props.onClose} aria-label="Close">✕</button>
      </div>
      <div className="flex gap-1 border-b border-slate-200 bg-white px-3 py-2 text-sm">
        {([["open", "Open"], ["resolved", "Resolved"], ["all", "All"], ["mine", "For you"]] as [Tab, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-3 py-1 ${tab === k ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {shown.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No comments here.</p>}
        {shown.map((t) => (
          <ThreadCard
            key={t.id}
            thread={t}
            me={props.me}
            members={props.members}
            focused={props.focusedId === t.id}
            onFocus={() => props.onFocus(t)}
            actions={props.actions}
            showQuote
          />
        ))}
      </div>
    </aside>
  );
}
