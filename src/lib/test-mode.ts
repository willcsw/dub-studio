/**
 * Test mode: local runs with fake providers, so nothing can reach a paid
 * service or production. It needs all three of: DUB_TEST_MODE=1, not running
 * on Vercel, and a Supabase URL on the local stack. A fetch guard makes any
 * stray call to a provider or queue host throw.
 */
const LOCAL_SUPABASE = "http://127.0.0.1:54321";
const BLOCKED_SUFFIXES = ["elevenlabs.io", "anthropic.com", "deepseek.com", "apify.com", "resend.com", "tokendockhq.com", "youtube.com", "supabase.co"];

export function isTestMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.DUB_TEST_MODE === "1" && !env.VERCEL && !!env.SUPABASE_URL?.startsWith(LOCAL_SUPABASE);
}

/** Install the fetch guard when process.env is in test mode. Cheap; call early (see supabase.ts). */
export function ensureTestGuard(): void {
  if (isTestMode()) installTestFetchGuard();
}

const GUARDED = Symbol.for("dub.testFetchGuard");

function isBlocked(host: string) {
  const h = host.toLowerCase();
  return BLOCKED_SUFFIXES.some((s) => h.endsWith(s)) || (h.includes("vercel") && h.includes("queue"));
}

/** Wrap globalThis.fetch (once) so calls to provider and queue hosts throw. */
export function installTestFetchGuard(): void {
  const current = globalThis.fetch as typeof fetch & { [GUARDED]?: boolean };
  if (current[GUARDED]) return;
  const guarded = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let host = "";
    try {
      host = new URL(raw).hostname;
    } catch {
      // relative URL: not an outbound host
    }
    if (host && isBlocked(host)) throw new Error(`blocked in test mode: ${host}`);
    return current(input, init);
  }) as typeof fetch & { [GUARDED]?: boolean };
  guarded[GUARDED] = true;
  globalThis.fetch = guarded;
}
