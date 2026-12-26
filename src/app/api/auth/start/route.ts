import { json, readJson } from "@/lib/api";
import { normalizeEmail, startSignIn } from "@/lib/signin";

/**
 * Step 1 of sign-in: email a link and a 6-digit code. Always answers the same
 * way, so it can't be used to find out who is invited.
 */
export async function POST(request: Request) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  if (!email) return json({ error: "Please enter a valid email address." }, 400);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  try {
    await startSignIn(email, ip);
  } catch (err) {
    console.error("[auth/start]", err);
  }
  return json({ ok: true });
}
