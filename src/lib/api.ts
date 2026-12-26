import { sessionFromRequest, type Session } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";

export function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

/**
 * Cross-site request check: a write authenticated by the cookie must come from
 * a page on this site. Reads and Bearer-token requests (iOS app) are exempt.
 */
export function originAllowed(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return true;
  if (request.headers.get("authorization")?.startsWith("Bearer ")) return true;
  return request.headers.get("origin") === new URL(request.url).origin;
}

/** Wrap a route handler: require a session and turn thrown errors into JSON. */
export function withSession<C>(
  handler: (request: Request, ctx: C, session: Session) => Promise<Response>,
) {
  return async (request: Request, ctx: C) => {
    if (!originAllowed(request)) return json({ error: "Cross-site request blocked" }, 403);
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
