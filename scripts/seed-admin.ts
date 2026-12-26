/**
 * Make someone an admin who can sign in by email, and give them every job
 * that has no owner yet. Run from the project folder:
 *   set -a; . ./.env.local; set +a; npx tsx scripts/seed-admin.ts you@example.com "Your Name"
 */
import { inviteMember } from "@/lib/members";
import { cleanName, normalizeEmail } from "@/lib/signin";
import { db, must } from "@/lib/supabase";

async function main() {
  const email = normalizeEmail(process.argv[2]);
  const name = cleanName(process.argv[3]);
  if (!email || !name) throw new Error('Usage: seed-admin.ts <email> "<name>"');

  await inviteMember({ email, name, role: "admin", invitedBy: null });
  const m = must(
    await db().from("dub_members").update({ role: "admin", name }).eq("email", email).select("id").single(),
  ) as { id: string };
  const jobs = must(await db().from("dub_jobs").update({ owner_id: m.id }).is("owner_id", null).select("id")) as unknown[];
  console.log(`admin ${email} ready; ${jobs.length} job(s) now owned by them`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
