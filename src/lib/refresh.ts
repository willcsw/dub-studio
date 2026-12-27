import { createToken, readToken } from "@/lib/auth";

/**
 * Trade a still-valid session token for a fresh one (iOS app). Only a v2 token
 * for a member who has not been removed qualifies; legacy passcode, expired,
 * tampered and removed-member tokens are all refused.
 */
export async function refreshSession(
  token: string | null,
  lookup: (id: string) => Promise<{ removed_at: string | null } | null>,
): Promise<{ token: string } | { error: "unauthorized" }> {
  const read = await readToken(token ?? undefined);
  if (!read || !("memberId" in read)) return { error: "unauthorized" };
  const member = await lookup(read.memberId);
  if (!member || member.removed_at) return { error: "unauthorized" };
  return { token: (await createToken(read.memberId)).value };
}
