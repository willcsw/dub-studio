import { SESSION_COOKIE, checkPasscode, createSession } from "@/lib/auth";
import { json, readJson } from "@/lib/api";

export async function POST(request: Request) {
  const body = await readJson(request);
  const passcode = typeof body.passcode === "string" ? body.passcode : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
  if (!name) return json({ error: "Please enter your name." }, 400);

  if (!(await checkPasscode(passcode))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "Wrong passcode." }, 401);
  }
  const session = await createSession(name);
  const res = json({ ok: true });
  res.headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=${encodeURIComponent(session.value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session.maxAge}${
      process.env.NODE_ENV === "production" ? "; Secure" : ""
    }`,
  );
  return res;
}
