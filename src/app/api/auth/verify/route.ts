import { json, readJson } from "@/lib/api";
import { signInResponse } from "@/lib/signin-response";
import { normalizeEmail, verifySignIn } from "@/lib/signin";

/** Step 2 of sign-in, with the 6-digit code from the email. */
export async function POST(request: Request) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const code = typeof body.code === "string" ? body.code.replace(/\s/g, "") : "";
  if (!email || !code) return json({ error: "Enter your email and the 6-digit code." }, 400);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return signInResponse(await verifySignIn(email, code, ip));
}
