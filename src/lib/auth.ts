/**
 * Sessions. After email sign-in (see signin.ts) the server issues a token
 * `{ v: 2, memberId, exp }` signed with HMAC-SHA256, sent as a cookie for the
 * website and in the JSON body for the iOS app (Authorization: Bearer).
 * Every API request re-reads the member row, so removing someone takes effect
 * at once. Uses Web Crypto so it works in the proxy and route handlers alike.
 *
 * While PASSCODE_LOGIN=1 (rollout only), the old shared-passcode login and its
 * `{ n, exp }` tokens are still accepted.
 */
export const SESSION_COOKIE = "studio_session";
const SESSION_DAYS = 30;

const enc = new TextEncoder();
const legacyEnabled = () => process.env.PASSCODE_LOGIN === "1";

function b64url(bytes: ArrayBuffer | Uint8Array) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function key() {
  // Never derived from the passcode: anyone who knows it could forge sessions.
  const secret = process.env.STUDIO_SESSION_SECRET;
  if (!secret) throw new Error("STUDIO_SESSION_SECRET must be set");
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function sign(data: string) {
  return b64url(await crypto.subtle.sign("HMAC", await key(), enc.encode(data)));
}

/** Constant-time passcode check (legacy login, rollout only). */
export async function checkPasscode(input: string) {
  const expected = process.env.STUDIO_PASSCODE;
  if (!expected || !legacyEnabled()) return false;
  const [a, b] = await Promise.all([sign(`pc:${input}`), sign(`pc:${expected}`)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Token = { value: string; maxAge: number };

async function issue(data: Record<string, unknown>): Promise<Token> {
  const payload = b64url(enc.encode(JSON.stringify({ ...data, exp: Date.now() + SESSION_DAYS * 86_400_000 })));
  return { value: `${payload}.${await sign(payload)}`, maxAge: SESSION_DAYS * 86_400 };
}

export function createToken(memberId: string) {
  return issue({ v: 2, memberId });
}

/** Legacy passcode session (rollout only). */
export function createLegacyToken(name: string) {
  return issue({ n: name });
}

export async function readToken(
  value: string | undefined,
): Promise<{ memberId: string } | { legacyName: string } | null> {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (typeof data.exp !== "number" || data.exp < Date.now()) return null;
    if (data.v === 2 && typeof data.memberId === "string" && data.memberId) return { memberId: data.memberId };
    if (legacyEnabled() && data.v === undefined && typeof data.n === "string") return { legacyName: data.n };
    return null;
  } catch {
    return null;
  }
}

export function tokenFromRequest(request: Request): string | undefined {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim() || undefined;
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) {
      try {
        return decodeURIComponent(v.join("="));
      } catch {
        return undefined; // malformed cookie: treat as signed out
      }
    }
  }
  return undefined;
}

export type MemberRow = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  removed_at: string | null;
};

export type Session = {
  /** null only for legacy passcode sessions during rollout. */
  memberId: string | null;
  email: string | null;
  name: string;
  role: "admin" | "member";
};

async function memberById(id: string): Promise<MemberRow | null> {
  const { db, must } = await import("@/lib/supabase");
  return must(
    await db().from("dub_members").select("id, email, name, role, removed_at").eq("id", id).maybeSingle(),
  ) as MemberRow | null;
}

export async function sessionFromRequest(
  request: Request,
  lookup: (id: string) => Promise<MemberRow | null> = memberById,
): Promise<Session | null> {
  const token = await readToken(tokenFromRequest(request));
  if (!token) return null;
  if ("legacyName" in token) return { memberId: null, email: null, name: token.legacyName, role: "member" };
  const m = await lookup(token.memberId);
  if (!m || m.removed_at) return null;
  return { memberId: m.id, email: m.email, name: m.name, role: m.role };
}

export function setSessionCookie(res: Response, token: Token) {
  res.headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(token.value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token.maxAge}${
      process.env.NODE_ENV === "production" ? "; Secure" : ""
    }`,
  );
  return res;
}

export function clearSessionCookie(res: Response) {
  res.headers.append("set-cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return res;
}
