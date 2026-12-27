/**
 * Print a session token for an existing member.
 *   npx -y -p node@22 node --import tsx scripts/mint-token.ts test-member@dubstudio.test
 * Default: the local test stack. --prod loads .env.local instead and refuses
 * @dubstudio.test emails.
 */
import { resolve } from "node:path";
import { loadTestEnv, parseEnvFile } from "./test-env";

async function main() {
  const args = process.argv.slice(2);
  const prod = args.includes("--prod");
  const email = args.find((a) => !a.startsWith("--"))?.trim().toLowerCase();
  if (!email) throw new Error("Usage: mint-token.ts <email> [--prod]");

  if (prod) {
    if (email.endsWith("@dubstudio.test")) throw new Error("refusing: @dubstudio.test emails are test-only");
    Object.assign(process.env, parseEnvFile(resolve(process.cwd(), ".env.local")));
  } else {
    loadTestEnv();
  }

  const { db, must } = await import("../src/lib/supabase");
  const { createToken } = await import("../src/lib/auth");
  const m = must(
    await db().from("dub_members").select("id").eq("email", email).is("removed_at", null).maybeSingle(),
  ) as { id: string } | null;
  if (!m) throw new Error(`no active member ${email}`);
  console.log((await createToken(m.id)).value);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
