import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const LOCAL_SUPABASE_URL = "http://127.0.0.1:54321";

/** Parse a simple KEY=VALUE env file (no printing of values). */
export function parseEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m || line.trimStart().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

/** Load .env.test.local into process.env; throw unless SUPABASE_URL is the local stack. */
export function loadTestEnv(): void {
  const file = resolve(process.cwd(), ".env.test.local");
  let env: Record<string, string>;
  try {
    env = parseEnvFile(file);
  } catch {
    throw new Error("missing .env.test.local (run: npm run db:test, then write it from `npx supabase status -o env`)");
  }
  if (!env.SUPABASE_URL?.startsWith(LOCAL_SUPABASE_URL)) {
    throw new Error(`.env.test.local SUPABASE_URL must start with ${LOCAL_SUPABASE_URL}`);
  }
  Object.assign(process.env, env);
}
