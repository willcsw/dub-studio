// Start `next dev` on :3200 against the LOCAL Supabase stack in test mode.
// The child env is built from scratch (PATH/HOME + the 4 keys + dummies), so no
// production value in the parent shell or .env.local can leak in.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";

const KEYS = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY", "STUDIO_SESSION_SECRET"];
const fail = (msg) => {
  console.error(`dev-test: ${msg}`);
  process.exit(1);
};

let text;
try {
  text = readFileSync(resolve(process.cwd(), ".env.test.local"), "utf8");
} catch {
  fail("missing .env.test.local (run `npm run db:test`, then create it from `npx supabase status -o env`; see .env.test.example)");
}
const file = {};
for (const line of text.split("\n")) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m && !line.trimStart().startsWith("#")) file[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
}
for (const k of KEYS) if (!file[k]) fail(`${k} is empty or missing in .env.test.local`);
if (!file.SUPABASE_URL.startsWith("http://127.0.0.1:54321")) fail("SUPABASE_URL must be http://127.0.0.1:54321 (local stack only)");

const dummy = "disabled-in-test";
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  ...Object.fromEntries(KEYS.map((k) => [k, file[k]])),
  DUB_TEST_MODE: "1",
  ELEVENLABS_API_KEY: dummy,
  ANTHROPIC_API_KEY: dummy,
  DEEPSEEK_API_KEY: dummy,
  TOKENDOCK_API_KEY: dummy,
  APIFY_TOKEN: dummy,
  RESEND_API_KEY: dummy,
  VERCEL_OIDC_TOKEN: dummy,
  ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
  DEEPSEEK_BASE_URL: "http://127.0.0.1:9",
  ELEVENLABS_BASE_URL: "http://127.0.0.1:9",
  TOKENDOCK_BASE_URL: "http://127.0.0.1:9",
  // Never let the production passcode load or enable legacy login.
  STUDIO_PASSCODE: randomBytes(16).toString("hex"),
  PASSCODE_LOGIN: "0",
  NEXT_PUBLIC_PASSCODE_LOGIN: "0",
};

// Node 22 (supabase-js needs a global WebSocket).
const child = spawn("npx", ["-y", "-p", "node@22", "node", "node_modules/next/dist/bin/next", "dev", "-p", "3200"], {
  env,
  stdio: "inherit",
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
