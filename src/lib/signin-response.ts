import { json } from "@/lib/api";
import { createToken, setSessionCookie } from "@/lib/auth";

/** Turn a sign-in result into a response: session cookie + token, or an error. */
export async function signInResponse(result: { memberId: string } | { error: "invalid" | "locked" }) {
  if ("error" in result) {
    return result.error === "locked"
      ? json({ error: "Too many wrong codes. Try again in 15 minutes." }, 429)
      : json({ error: "That code is wrong or has expired. Request a new one." }, 400);
  }
  const token = await createToken(result.memberId);
  return setSessionCookie(json({ ok: true, token: token.value }), token);
}
