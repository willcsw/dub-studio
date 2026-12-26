"use client";

import { useState } from "react";
import { btn } from "@/components/ui";
import { safeNext } from "@/lib/next-path";

/**
 * Opened from the link in the sign-in email. Signing in needs a button press,
 * so email security scanners that open links automatically can't use up the
 * one-time link.
 */
export default function ConfirmPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    setError("");
    const tokenHash = new URLSearchParams(window.location.search).get("token_hash") ?? "";
    const res = await fetch("/api/auth/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tokenHash }),
    });
    if (res.ok) {
      let next: string | null = null;
      try {
        next = sessionStorage.getItem("signin_next");
        sessionStorage.removeItem("signin_next");
      } catch {}
      window.location.href = safeNext(next);
      return;
    }
    setError(
      (await res.json().catch(() => ({}))).error ?? "This sign-in link has expired or was already used.",
    );
    setBusy(false);
  }

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
        <h1 className="text-xl font-semibold">Sign in to Dub Studio</h1>
        <button type="button" onClick={signIn} disabled={busy} className={`${btn.primary} w-full`}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        {error && (
          <p className="text-sm text-red-600">
            {error} <a href="/login" className="underline">Get a new code</a>
          </p>
        )}
      </div>
    </main>
  );
}
