/**
 * Invite-only email sign-in. Supabase Auth sends the email (a link and a
 * 6-digit code) and checks the code; we only let invited, active members in,
 * throttle attempts, and then issue our own session (see auth.ts).
 *
 * Supabase sign-in calls always run on a fresh anon client (authClient()),
 * never on db(): a signed-in session on the shared service-role client would
 * make every later query run as that user.
 */
import type { MemberRow } from "@/lib/auth";

const WINDOW_MS = 15 * 60_000;
const IP_WINDOW_MS = 60 * 60_000;
// Each limit counts the attempt being made (it's recorded before counting).
const LIMITS = { emailStarts: 3, ipStarts: 20, emailVerifies: 5, ipVerifies: 30 };

type Counts = { emailStarts: number; ipStarts: number; emailVerifies: number; ipVerifies: number };

export type SignInDeps = {
  member(email: string): Promise<MemberRow | null>;
  /** Attempts in the windows: per email in 15 min, per IP in 1 hour. */
  countAttempts(email: string, ip: string | null): Promise<Counts>;
  record(kind: "start" | "verify", email: string, ip: string | null): Promise<void>;
  sendOtp(email: string): Promise<void>;
  /** Returns the auth user (id = member id) when the code or link is valid. */
  verifyOtp(input: { email: string; code: string } | { tokenHash: string }): Promise<{ id: string; email: string } | null>;
};

export function normalizeEmail(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const e = s.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

export function cleanName(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const n = s.replace(/[\r\n]/g, "").trim().slice(0, 60);
  return n || null;
}

export function isThrottled(c: Counts, kind: "start" | "verify"): boolean {
  if (kind === "start") return c.emailStarts > LIMITS.emailStarts || c.ipStarts > LIMITS.ipStarts;
  return c.emailVerifies > LIMITS.emailVerifies || c.ipVerifies > LIMITS.ipVerifies;
}

const active = (m: MemberRow | null): m is MemberRow => !!m && !m.removed_at;

/*
 * Every attempt is recorded first and then counted, so simultaneous requests
 * can't all slip under a limit before any of them is written down.
 */

export async function startSignIn(email: string, ip: string | null, deps: SignInDeps = liveDeps()): Promise<void> {
  await deps.record("start", email, ip);
  if (isThrottled(await deps.countAttempts(email, ip), "start")) return;
  if (!active(await deps.member(email))) return;
  await deps.sendOtp(email);
}

type VerifyResult = { memberId: string } | { error: "invalid" | "locked" };

export async function verifySignIn(
  email: string,
  code: string,
  ip: string | null,
  deps: SignInDeps = liveDeps(),
): Promise<VerifyResult> {
  await deps.record("verify", email, ip);
  if (isThrottled(await deps.countAttempts(email, ip), "verify")) return { error: "locked" };
  // Only invited people's codes go to Supabase, whose limits all users share.
  const member = await deps.member(email);
  if (!active(member) || !/^\d{6}$/.test(code)) return { error: "invalid" };
  const user = await deps.verifyOtp({ email, code });
  if (!user || user.id !== member.id) return { error: "invalid" };
  return { memberId: member.id };
}

/** The link in the email. Its token is long and random, so no per-email lock. */
export async function verifyTokenHash(tokenHash: string, deps: SignInDeps = liveDeps()): Promise<VerifyResult> {
  const user = tokenHash ? await deps.verifyOtp({ tokenHash }) : null;
  const member = user ? await deps.member(user.email) : null;
  if (!user || !active(member) || member.id !== user.id) return { error: "invalid" };
  return { memberId: member.id };
}

/* ------------------------------------------------------------------ */

function liveDeps(): SignInDeps {
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  return {
    async member(email) {
      const { db, must } = await import("@/lib/supabase");
      return must(
        await db().from("dub_members").select("id, email, name, role, removed_at").eq("email", email).maybeSingle(),
      ) as MemberRow | null;
    },
    async countAttempts(email, ip) {
      const { db } = await import("@/lib/supabase");
      const count = async (kind: string, col: "email" | "ip", value: string, ms: number) => {
        const { count, error } = await db()
          .from("dub_auth_attempts")
          .select("id", { count: "exact", head: true })
          .eq("kind", kind)
          .eq(col, value)
          .gte("created_at", since(ms));
        if (error) throw new Error(error.message);
        return count ?? 0;
      };
      const [emailStarts, ipStarts, emailVerifies, ipVerifies] = await Promise.all([
        count("start", "email", email, WINDOW_MS),
        ip ? count("start", "ip", ip, IP_WINDOW_MS) : Promise.resolve(0),
        count("verify", "email", email, WINDOW_MS),
        ip ? count("verify", "ip", ip, IP_WINDOW_MS) : Promise.resolve(0),
      ]);
      return { emailStarts, ipStarts, emailVerifies, ipVerifies };
    },
    async record(kind, email, ip) {
      const { db, must } = await import("@/lib/supabase");
      must(await db().from("dub_auth_attempts").insert({ kind, email, ip }));
    },
    async sendOtp(email) {
      const { authClient } = await import("@/lib/supabase");
      const { error } = await authClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) console.error("[signin] send failed:", error.message);
    },
    async verifyOtp(input) {
      const { authClient } = await import("@/lib/supabase");
      const { data, error } =
        "tokenHash" in input
          ? await authClient().auth.verifyOtp({ token_hash: input.tokenHash, type: "email" })
          : await authClient().auth.verifyOtp({ email: input.email, token: input.code, type: "email" });
      if (error || !data.user?.email) return null;
      return { id: data.user.id, email: data.user.email.toLowerCase() };
    },
  };
}
