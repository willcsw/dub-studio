import { deleteAccount, liveAccountDeps } from "@/lib/account";
import { json, withSession } from "@/lib/api";
import { clearSessionCookie } from "@/lib/auth";

/** Who is signed in. */
export const GET = withSession(async (_req, _ctx, session) => json({ me: session }));

/** Delete my account (offered in the iOS app's Settings; the website has no delete button and points people to the app). */
export const DELETE = withSession(async (_req, _ctx, session) => {
  if (!session.memberId) return json({ error: "Sign in with your email to delete your account." }, 403);
  const result = await deleteAccount(session.memberId, liveAccountDeps);
  if (result === "last_admin") {
    return json(
      { error: "You're the only admin. Make someone else an admin before deleting your account." },
      409,
    );
  }
  return clearSessionCookie(json({ ok: true }));
});
