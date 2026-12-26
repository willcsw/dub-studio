"use client";

import { useCallback, useEffect, useState } from "react";
import { Header, btn, input } from "@/components/ui";

type Member = { id: string; email: string; name: string; role: "admin" | "member" };

export default function MembersPage() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [m, me] = await Promise.all([fetch("/api/members"), fetch("/api/me")]);
    if (m.ok) setMembers((await m.json()).members);
    if (me.ok) setMeId((await me.json()).me?.memberId ?? null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("/api/members"), fetch("/api/me")])
      .then(async ([m, me]) => {
        if (cancelled) return;
        if (m.ok) setMembers((await m.json()).members);
        if (me.ok) setMeId((await me.json()).me?.memberId ?? null);
      })
      .catch(() => !cancelled && setError("Could not load members."));
    return () => {
      cancelled = true;
    };
  }, []);

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError("");
    setNotice("");
    const res = await fetch("/api/members", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: data.get("name"), email: data.get("email") }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Could not invite.");
    form.reset();
    setNotice(`${body.member.name} can now sign in at ${window.location.origin}/login with ${body.member.email}.`);
    await load();
  }

  async function remove(m: Member) {
    if (!confirm(`Remove ${m.name}? They'll be signed out and can't sign in again unless re-invited.`)) return;
    setError("");
    const res = await fetch(`/api/members/${m.id}`, { method: "DELETE" });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Could not remove.");
    await load();
  }

  return (
    <>
      <Header />
      <main className="mx-auto max-w-3xl space-y-8 px-4 py-8">
        <h1 className="text-2xl font-semibold">Members</h1>

        <form onSubmit={invite} className="space-y-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <h2 className="font-semibold">Invite someone</h2>
          <p className="text-sm text-slate-600">
            They sign in at the login page with this email. Dub Studio doesn&apos;t send an invite email, so tell them yourself.
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr_auto]">
            <input name="name" required maxLength={60} placeholder="Name" className={input} />
            <input name="email" type="email" required placeholder="Email" className={input} />
            <button type="submit" disabled={busy} className={btn.primary}>{busy ? "Inviting…" : "Invite"}</button>
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          {notice && <p className="text-sm text-green-700">{notice}</p>}
        </form>

        <ul className="divide-y divide-slate-200 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          {members === null && <li className="p-4 text-sm text-slate-500">Loading…</li>}
          {members?.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-4 p-4">
              <div>
                <p className="font-medium">
                  {m.name} {m.role === "admin" && <span className="ml-1 rounded bg-indigo-50 px-1.5 py-0.5 text-xs text-indigo-700">admin</span>}
                </p>
                <p className="text-sm text-slate-500">{m.email}</p>
              </div>
              {m.id !== meId && (
                <button onClick={() => remove(m)} className="text-sm text-red-600 hover:text-red-800">Remove</button>
              )}
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
