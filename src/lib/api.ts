import { sessionFromRequest, type Session } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";

export function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

/** Wrap a route handler: require a session and turn thrown errors into JSON. */
export function withSession<C>(
  handler: (request: Request, ctx: C, session: Session) => Promise<Response>,
) {
  return async (request: Request, ctx: C) => {
    const session = await sessionFromRequest(request);
    if (!session) return json({ error: "Not signed in" }, 401);
    try {
      return await handler(request, ctx, session);
    } catch (err) {
      console.error(`[api] ${request.method} ${new URL(request.url).pathname}`, err);
      return json({ error: errorMessage(err) }, 500);
    }
  };
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}
