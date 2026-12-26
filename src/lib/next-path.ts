/** Where to go after sign-in: only a path on this site, otherwise the studio. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return "/studio";
  return next;
}
