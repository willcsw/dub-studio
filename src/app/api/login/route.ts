import { checkPasscode, createLegacyToken, setSessionCookie } from "@/lib/auth";
import { json, readJson } from "@/lib/api";

/** Legacy shared-passcode login, only while PASSCODE_LOGIN=1 (rollout). */
export async function POST(request: Request) {
  if (process.env.PASSCODE_LOGIN !== "1") return json({ error: "Passcode sign-in is turned off." }, 410);
  const body = await readJson(request);
  const passcode = typeof body.passcode === "string" ? body.passcode : "";
  const name = typeof body.name === "string" ? body.name.trim().replace(/[\r\n]/g, "").slice(0, 60) : "";
  if (!name) return json({ error: "Please enter your name." }, 400);

  if (!(await checkPasscode(passcode))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return json({ error: "Wrong passcode." }, 401);
  }
  return setSessionCookie(json({ ok: true }), await createLegacyToken(name));
}
