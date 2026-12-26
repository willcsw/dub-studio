import { NextResponse, type NextRequest } from "next/server";
import { readToken, tokenFromRequest } from "@/lib/auth";

/**
 * Signed-in check for pages and job APIs (signature only, so it's fast; route
 * handlers also check the member is still active). Sign-in pages and
 * /api/auth/* aren't matched.
 */
export async function proxy(request: NextRequest) {
  if (await readToken(tokenFromRequest(request))) return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const url = new URL("/login", request.url);
  url.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/", "/studio/:path*", "/api/jobs/:path*", "/api/members/:path*", "/api/comments/:path*", "/api/me"],
};
