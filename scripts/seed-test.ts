/**
 * Seed the LOCAL test stack: bucket, an admin, a member and one finished job.
 * Idempotent. Run: npx -y -p node@22 node --import tsx scripts/seed-test.ts
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadTestEnv } from "./test-env";

type Fixture = {
  title: string;
  source_lang: string;
  target_lang: string;
  segments: { start_s: number; end_s: number; speaker: string; source_text: string; draft_text: string; final_text: string }[];
};

async function main() {
  loadTestEnv();
  const { db, bucket, must } = await import("../src/lib/supabase");
  const { inviteMember } = await import("../src/lib/members");
  const { pcmToWav } = await import("../src/lib/wav");
  const { pcmToMp3 } = await import("../src/lib/mp3");
  const { config, STEPS } = await import("../src/config/pipeline");

  const fx = JSON.parse(readFileSync(resolve(process.cwd(), "fixtures/sample-job.json"), "utf8")) as Fixture;
  const rate = config.sampleRate;
  const silence = (seconds: number) => new Uint8Array(Math.round(seconds * rate) * 2);

  // Bucket (the migration creates it; this covers a stack where it is missing).
  const made = await db().storage.createBucket(config.storageBucket, { public: false, fileSizeLimit: 52428800 });
  if (made.error && !/already exists|duplicate/i.test(made.error.message)) throw new Error(made.error.message);

  const admin = await inviteMember({ email: "test-admin@dubstudio.test", name: "Test Admin", role: "admin", invitedBy: null });
  const adminRow = must(
    await db().from("dub_members").update({ role: "admin", name: "Test Admin" }).eq("email", "test-admin@dubstudio.test").select("id").single(),
  ) as { id: string };
  await inviteMember({ email: "test-member@dubstudio.test", name: "Test Member", role: "member", invitedBy: adminRow.id });
  const member = must(
    await db().from("dub_members").select("id").eq("email", "test-member@dubstudio.test").single(),
  ) as { id: string };
  void admin;

  // Replace any earlier sample job (cascade removes steps + segments).
  must(await db().from("dub_jobs").delete().eq("title", fx.title).eq("created_by", "seed-test"));

  const job = must(
    await db()
      .from("dub_jobs")
      .insert({
        title: fx.title,
        created_by: "seed-test",
        owner_id: member.id,
        source_lang: fx.source_lang,
        target_lang: fx.target_lang,
        status: "done",
        duration_s: 12,
      })
      .select("id")
      .single(),
  ) as { id: string };
  const id = job.id;

  const originalPath = `jobs/${id}/original.wav`;
  const original = pcmToWav(silence(12), rate);
  must(await bucket().upload(originalPath, original, { contentType: "audio/wav", upsert: true }));

  const metas: Record<string, object> = {
    transcribe: { models: ["scribe_v2"] },
    translate: { models: ["fake-llm"] },
    review: { models: ["fake-llm"] },
    synthesize: { models: ["eleven_v3"] },
    assemble: {},
  };
  const now = new Date().toISOString();
  must(
    await db().from("dub_steps").insert(
      STEPS.map((step, i) => ({
        job_id: id,
        step,
        position: i,
        status: "done",
        attempts: 1,
        started_at: now,
        finished_at: now,
        meta: metas[step] ?? {},
      })),
    ),
  );

  const rows = [];
  for (const [idx, s] of fx.segments.entries()) {
    const seconds = Math.max(0.5, Number((s.end_s - s.start_s).toFixed(3)));
    const path = `jobs/${id}/lines/${String(idx).padStart(5, "0")}.wav`;
    must(await bucket().upload(path, pcmToWav(silence(seconds), rate), { contentType: "audio/wav", upsert: true }));
    rows.push({
      job_id: id,
      idx,
      start_s: s.start_s,
      end_s: s.end_s,
      speaker: s.speaker,
      source_text: s.source_text,
      draft_text: s.draft_text,
      final_text: s.final_text,
      review_status: "ok",
      tts_status: "done",
      tts_path: path,
      tts_duration_s: seconds,
      tts_speed: 1,
    });
  }
  must(await db().from("dub_segments").insert(rows));

  const outputPath = `jobs/${id}/output.mp3`;
  must(await bucket().upload(outputPath, await pcmToMp3(silence(12), rate), { contentType: "audio/mpeg", upsert: true }));
  must(
    await db()
      .from("dub_jobs")
      .update({ original_path: originalPath, original_name: "original.wav", original_mime: "audio/wav", original_bytes: original.byteLength, output_path: outputPath })
      .eq("id", id),
  );

  console.log(id);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
