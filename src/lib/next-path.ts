/**
 * Where to go after sign-in: only a path on this site, otherwise the studio.
 * Control characters are rejected because browsers strip them from URLs
 * ("/\t/evil.com" becomes "//evil.com", another site).
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(next)) return "/studio";
  return next;
}
