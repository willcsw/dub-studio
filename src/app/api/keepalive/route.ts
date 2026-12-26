import { handleSchedule } from "@vercel/schedules";
import { db, must } from "@/lib/supabase";

/**
 * Daily database query (see "keepalive" in vercel.json). Supabase pauses
 * free projects after about a week without activity, and a paused database
 * makes the whole site fail. Only Vercel's scheduler can trigger this.
 */
export const POST = handleSchedule(async (metadata) => {
  must(await db().from("dub_jobs").select("id").limit(1));
  console.log(`[keepalive] ${metadata.executionId} ok`);
});
