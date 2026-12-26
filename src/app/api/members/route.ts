import { json, readJson, withSession } from "@/lib/api";
import { activeMembers, inviteMember, isAdmin } from "@/lib/members";
import { cleanName, normalizeEmail } from "@/lib/signin";

/** Everyone who can sign in (also used for @mentions). */
export const GET = withSession(async () => json({ members: await activeMembers() }));

/** Invite someone by email (admins only). */
export const POST = withSession(async (request, _ctx, session) => {
  if (!isAdmin(session)) return json({ error: "Only admins can invite people." }, 403);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const name = cleanName(body.name);
  if (!email || !name) return json({ error: "Enter a name and a valid email address." }, 400);
  const member = await inviteMember({ email, name, invitedBy: session.memberId });
  if (!member) return json({ error: "That person is already a member." }, 409);
  return json({ member });
});
