import { json, withSession } from "@/lib/api";

/** Who is signed in. */
export const GET = withSession(async (_req, _ctx, session) => json({ me: session }));
