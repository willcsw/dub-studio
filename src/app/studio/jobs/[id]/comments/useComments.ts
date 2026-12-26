"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ThreadDTO } from "@/lib/comments";

export type Me = { memberId: string | null; name: string; role: "admin" | "member" };
export type MemberLite = { id: string; name: string; email: string };

const POLL_MS = 5000;

async function getJson<T>(url: string): Promise<T | null> {
  const res = await fetch(url).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}

/**
 * All comment threads of a job, refreshed every 5 s while the page is visible
 * (and when it regains focus), plus who I am and who can be @mentioned.
 */
export function useComments(jobId: string, onFirstLoad?: (threads: ThreadDTO[]) => void) {
  const [threads, setThreads] = useState<ThreadDTO[] | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [members, setMembers] = useState<MemberLite[]>([]);
  const first = useRef(onFirstLoad);

  const refresh = useCallback(async () => {
    const body = await getJson<{ threads: ThreadDTO[] }>(`/api/jobs/${jobId}/comments`);
    if (!body) return;
    setThreads(body.threads);
    if (first.current) {
      const cb = first.current;
      first.current = undefined;
      cb(body.threads);
    }
  }, [jobId]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getJson<{ me: Me }>("/api/me"), getJson<{ members: MemberLite[] }>("/api/members")]).then(([m, list]) => {
      if (cancelled) return;
      if (m) setMe(m.me);
      if (list) setMembers(list.members);
    });
    const tick = () => document.visibilityState === "visible" && void refresh();
    tick();
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [refresh]);

  /** Optimistic local change (e.g. clear an unread dot) until the next refresh. */
  const patch = useCallback((id: string, change: Partial<ThreadDTO>) => {
    setThreads((ts) => ts?.map((t) => (t.id === id ? { ...t, ...change } : t)) ?? ts);
  }, []);

  return { threads, me, members, refresh, patch };
}

/** POST/PATCH/DELETE helper returning { ok, body }. */
export async function send(path: string, method: string, body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
}
