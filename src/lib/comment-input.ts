import type { Anchor } from "@/lib/anchors";
import type { Session } from "@/lib/auth";

export const MAX_BODY = 4000;

/** Trimmed comment text, or null if empty or too long. */
export function cleanBody(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const b = v.trim();
  return b && b.length <= MAX_BODY ? b : null;
}

export function parseAnchor(v: unknown): Anchor | null {
  if (!v || typeof v !== "object") return null;
  const a = v as Record<string, unknown>;
  const okId = (x: unknown) => typeof x === "string" && /^[0-9a-f-]{36}$/.test(x);
  const okOff = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 100_000;
  if (!okId(a.startSeg) || !okId(a.endSeg) || !okOff(a.startOffset) || !okOff(a.endOffset)) return null;
  return { startSeg: a.startSeg as string, startOffset: a.startOffset as number, endSeg: a.endSeg as string, endOffset: a.endOffset as number };
}

/** Commenting needs a real member (not a legacy passcode session). */
export function member(session: Session): (Session & { memberId: string }) | null {
  return session.memberId ? (session as Session & { memberId: string }) : null;
}

export const SIGN_IN_TO_COMMENT = "Sign in with your email to comment.";
