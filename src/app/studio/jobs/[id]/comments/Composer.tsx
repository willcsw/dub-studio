"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { fromStored, toStored } from "@/lib/mentions";
import type { MemberLite } from "./useComments";

/**
 * Comment box with @mentions: typing "@" lists members; picking one inserts
 * "@Name", which is saved as a mention token.
 */
export function Composer(props: {
  members: MemberLite[];
  initial?: string;
  placeholder: string;
  submitLabel: string;
  autoFocus?: boolean;
  maxLength?: number;
  onSubmit(body: string): Promise<boolean>;
  /** An extra button left of submit (e.g. "Ask AI" in an AI thread). */
  secondary?: { label: string; onSubmit(body: string): Promise<boolean> };
  onCancel?(): void;
}) {
  const start = fromStored(props.initial ?? "");
  const [text, setText] = useState(start.text);
  const [picked, setPicked] = useState(start.picked);
  const [query, setQuery] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);

  // Put the cursor after an inserted @mention as soon as React has updated
  // the box, before any further keystrokes arrive.
  useLayoutEffect(() => {
    if (caret.current === null || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const matches =
    query === null ? [] : props.members.filter((m) => m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 6);

  function onChange(value: string, caret: number) {
    setText(value);
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret));
    setQuery(m ? m[2] : null);
  }

  function pick(m: MemberLite) {
    const el = box.current!;
    const at = el.selectionStart;
    const before = text.slice(0, at).replace(/@([^\s@]{0,30})$/, `@${m.name} `);
    const next = before + text.slice(at);
    setText(next);
    setPicked((p) => (p.some((x) => x.id === m.id) ? p : [...p, { id: m.id, name: m.name }]));
    setQuery(null);
    caret.current = before.length;
  }

  async function submit(send = props.onSubmit) {
    const body = toStored(text.trim(), picked.filter((p) => text.includes(`@${p.name}`)));
    if (!body) return;
    setBusy(true);
    const ok = await send(body);
    setBusy(false);
    if (ok) {
      setText("");
      setPicked([]);
    }
  }

  return (
    <div className="relative space-y-2" onClick={(e) => e.stopPropagation()}>
      <textarea
        ref={box}
        value={text}
        autoFocus={props.autoFocus}
        rows={2}
        maxLength={props.maxLength ?? 4000}
        placeholder={props.placeholder}
        onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (query !== null && matches.length && (e.key === "Enter" || e.key === "Tab")) {
            e.preventDefault();
            pick(matches[0]);
          } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape") {
            if (query !== null) setQuery(null);
            else props.onCancel?.();
          }
        }}
        className="w-full resize-y rounded-lg p-2 text-sm ring-1 ring-slate-300 focus:ring-2 focus:ring-indigo-600 focus:outline-none"
      />
      {query !== null && matches.length > 0 && (
        <ul className="absolute top-full left-0 z-30 mt-1 w-full overflow-hidden rounded-lg bg-white text-sm shadow-lg ring-1 ring-slate-200">
          {matches.map((m) => (
            <li key={m.id}>
              <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onMouseDown={(e) => (e.preventDefault(), pick(m))}>
                <span className="font-medium">{m.name}</span> <span className="text-slate-500">{m.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end gap-2">
        {props.onCancel && (
          <button type="button" className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100" onClick={props.onCancel}>
            Cancel
          </button>
        )}
        {props.secondary && (
          <button
            type="button"
            disabled={busy || !text.trim()}
            onClick={() => submit(props.secondary!.onSubmit)}
            className="rounded-lg px-3 py-1.5 text-sm font-semibold text-indigo-700 ring-1 ring-indigo-300 hover:bg-indigo-50 disabled:opacity-50"
          >
            {props.secondary.label}
          </button>
        )}
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => submit()}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {busy ? "Saving…" : props.submitLabel}
        </button>
      </div>
    </div>
  );
}
