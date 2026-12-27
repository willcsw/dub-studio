import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config } from "@/config/pipeline";
import { ensureTestGuard } from "@/lib/test-mode";

/** Service-role client. Server only: it bypasses row-level security. */
let client: SupabaseClient | null = null;

export function db(): SupabaseClient {
  ensureTestGuard(); // every request path touches the DB, so the guard is up before any outbound call
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/**
 * A new anon-key client for Supabase Auth sign-in calls. One per call, never
 * shared, never stored: see signin.ts for why this must not be db().
 */
export function authClient(): SupabaseClient {
  ensureTestGuard();
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY must be set");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

export function bucket() {
  return db().storage.from(config.storageBucket);
}

/** Throw on a Supabase error, return data otherwise. */
export function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}
