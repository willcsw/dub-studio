"use client";

import { useState } from "react";
import { btn, input } from "@/components/ui";
import { safeNext } from "@/lib/next-path";

const passcodeAllowed = process.env.NEXT_PUBLIC_PASSCODE_LOGIN === "1";

function nextFromUrl() {
  return safeNext(new URLSearchParams(window.location.search).get("next"));
}

async function post(path: string, body: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
}

export default function LoginPage() {
  const [step, setStep] = useState<"email" | "code" | "passcode">("email");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    const r = await post("/api/auth/start", { email });
    setBusy(false);
    if (!r.ok) return setError(r.body.error ?? "Could not send the email.");
    try {
      sessionStorage.setItem("signin_next", nextFromUrl()); // for the link in the email
    } catch {}
    setStep("code");
  }

  async function verify(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const code = String(new FormData(e.currentTarget).get("code") ?? "");
    const r = await post("/api/auth/verify", { email, code });
    if (r.ok) return void (window.location.href = nextFromUrl());
    setError(r.body.error ?? "Sign-in failed.");
    setBusy(false);
  }

  async function passcode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    const r = await post("/api/login", { name: form.get("name"), passcode: form.get("passcode") });
    if (r.ok) return void (window.location.href = nextFromUrl());
    setError(r.body.error ?? "Sign-in failed.");
    setBusy(false);
  }

  const card = "w-full max-w-sm space-y-4 rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200";
  return (
    <main className="grid min-h-screen place-items-center px-4">
      {step === "email" && (
        <form onSubmit={sendCode} className={card}>
          <h1 className="text-xl font-semibold">Dub Studio</h1>
          <p className="text-sm text-slate-600">Sign in with the email you were invited with. We&apos;ll email you a sign-in link and code.</p>
          <div>
            <label htmlFor="email" className="text-sm font-medium">Email</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={`mt-1 ${input}`} />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button type="submit" disabled={busy} className={`${btn.primary} w-full`}>
            {busy ? "Sending…" : "Email me a sign-in code"}
          </button>
          {passcodeAllowed && (
            <button type="button" className="w-full text-sm text-slate-500 hover:text-slate-800" onClick={() => setStep("passcode")}>
              Use the passcode instead
            </button>
          )}
        </form>
      )}

      {step === "code" && (
        <form onSubmit={verify} className={card}>
          <h1 className="text-xl font-semibold">Check your email</h1>
          <p className="text-sm text-slate-600">
            If <strong>{email}</strong> is invited, a sign-in email is on its way. Tap the link in it, or enter the 6-digit code here. It expires in 15 minutes.
          </p>
          <div>
            <label htmlFor="code" className="text-sm font-medium">6-digit code</label>
            <input id="code" name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} className={`mt-1 ${input} tracking-widest`} />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button type="submit" disabled={busy} className={`${btn.primary} w-full`}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <div className="flex justify-between text-sm text-slate-500">
            <button type="button" className="hover:text-slate-800" onClick={() => setStep("email")}>Use another email</button>
            <button type="button" className="hover:text-slate-800" disabled={busy} onClick={() => sendCode()}>Send a new code</button>
          </div>
        </form>
      )}

      {step === "passcode" && (
        <form onSubmit={passcode} className={card}>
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
          <button type="submit" disabled={busy} className={`${btn.primary} w-full`}>{busy ? "Signing in…" : "Sign in"}</button>
          <button type="button" className="w-full text-sm text-slate-500 hover:text-slate-800" onClick={() => setStep("email")}>
            Sign in with email instead
          </button>
        </form>
      )}
    </main>
  );
}
