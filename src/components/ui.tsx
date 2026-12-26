"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { JobStatus, StepStatus } from "@/lib/pipeline/types";

export const btn = {
  primary:
    "inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed",
  secondary:
    "inline-flex items-center justify-center rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-slate-800 ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed",
  danger:
    "inline-flex items-center justify-center rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-50",
};

export const input =
  "block w-full rounded-lg border-0 bg-white px-3 py-2 text-slate-900 shadow-sm ring-1 ring-slate-300 focus:ring-2 focus:ring-indigo-600 focus:outline-none";

const jobColors: Record<JobStatus, string> = {
  uploading: "bg-slate-100 text-slate-700",
  running: "bg-blue-100 text-blue-800",
  paused: "bg-amber-100 text-amber-800",
  done: "bg-emerald-100 text-emerald-800",
};
const jobLabels: Record<JobStatus, string> = {
  uploading: "Uploading",
  running: "Processing",
  paused: "Needs attention",
  done: "Done",
};

export function JobBadge({ status }: { status: JobStatus }) {
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${jobColors[status]}`}>{jobLabels[status]}</span>
  );
}

const stepColors: Record<StepStatus, string> = {
  pending: "bg-slate-200 text-slate-600",
  running: "bg-blue-600 text-white",
  done: "bg-emerald-600 text-white",
  failed: "bg-red-600 text-white",
};

export function StepDot({ status, n }: { status: StepStatus; n: number }) {
  return (
    <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${stepColors[status]}`}>
      {status === "done" ? "✓" : status === "failed" ? "!" : n}
    </span>
  );
}

export function formatTime(s: number | string | null) {
  const n = Math.max(0, Number(s ?? 0));
  const m = Math.floor(n / 60);
  const sec = (n % 60).toFixed(1).padStart(4, "0");
  return `${m}:${sec}`;
}

type Me = { name: string; role: "admin" | "member" };

export function Header() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => !cancelled && b?.me && setMe(b.me))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4">
        <a href="/studio" className="font-semibold tracking-tight">
          Dub Studio
        </a>
        <div className="flex items-center gap-4 text-sm text-slate-600">
          {me?.role === "admin" && (
            <a href="/studio/members" className="hover:text-slate-900">
              Members
            </a>
          )}
          {me && <span>{me.name}</span>}
          <button
            className="hover:text-slate-900"
            onClick={async () => {
              await fetch("/api/logout", { method: "POST" });
              router.push("/login");
            }}
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
