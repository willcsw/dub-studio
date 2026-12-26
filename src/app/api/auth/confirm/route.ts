import { readJson } from "@/lib/api";
import { signInResponse } from "@/lib/signin-response";
import { verifyTokenHash } from "@/lib/signin";

/** Step 2 of sign-in via the link in the email (posted by the /auth/confirm page). */
export async function POST(request: Request) {
  const body = await readJson(request);
  const tokenHash = typeof body.tokenHash === "string" ? body.tokenHash.slice(0, 200) : "";
  return signInResponse(await verifyTokenHash(tokenHash));
}
