"use client";

import { useState } from "react";
import { btn, input } from "@/components/ui";

export default function LoginPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: form.get("name"), passcode: form.get("passcode") }),
    });
    if (res.ok) {
      const next = new URLSearchParams(window.location.search).get("next");
      window.location.href = next && next.startsWith("/") && !next.startsWith("//") ? next : "/studio";
      return;
    }
    setError((await res.json().catch(() => ({}))).error ?? "Sign-in failed.");
    setBusy(false);
  }

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
        <h1 className="text-xl font-semibold">Dub Studio</h1>
        <div>
          <label htmlFor="name" className="text-sm font-medium">Your name</label>
          <input id="name" name="name" required maxLength={60} autoComplete="name" className={`mt-1 ${input}`} />
        </div>
        <div>
          <label htmlFor="passcode" className="text-sm font-medium">Passcode</label>
          <input id="passcode" name="passcode" type="password" required autoComplete="current-password" className={`mt-1 ${input}`} />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className={`${btn.primary} w-full`}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
