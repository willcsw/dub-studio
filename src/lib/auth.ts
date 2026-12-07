/**
 * Shared-passcode login. The cookie holds the user's display name and an
 * expiry, signed with HMAC-SHA256. Uses Web Crypto so it works in the proxy
 * and in route handlers alike. Changing STUDIO_PASSCODE signs everyone out.
 */
export const SESSION_COOKIE = "studio_session";
const SESSION_DAYS = 30;

const enc = new TextEncoder();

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
  const passcode = process.env.STUDIO_PASSCODE;
  if (!passcode) throw new Error("STUDIO_PASSCODE must be set");
  const secret = process.env.STUDIO_SESSION_SECRET ?? `session:${passcode}`;
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function sign(data: string) {
  return b64url(await crypto.subtle.sign("HMAC", await key(), enc.encode(data)));
}

/** Constant-time passcode check (compares HMACs, not the raw strings). */
export async function checkPasscode(input: string) {
  const expected = process.env.STUDIO_PASSCODE;
  if (!expected) return false;
  const [a, b] = await Promise.all([sign(`pc:${input}`), sign(`pc:${expected}`)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSession(name: string) {
  const payload = b64url(
    enc.encode(JSON.stringify({ n: name, exp: Date.now() + SESSION_DAYS * 86_400_000 })),
  );
  return { value: `${payload}.${await sign(payload)}`, maxAge: SESSION_DAYS * 86_400 };
}

export type Session = { name: string };

export async function readSession(cookieValue: string | undefined): Promise<Session | null> {
  if (!cookieValue) return null;
  const [payload, sig] = cookieValue.split(".");
  if (!payload || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    if (typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { name: String(data.n ?? "") };
  } catch {
    return null;
  }
}

function cookieFrom(request: Request) {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export function sessionFromRequest(request: Request) {
  return readSession(cookieFrom(request));
}
