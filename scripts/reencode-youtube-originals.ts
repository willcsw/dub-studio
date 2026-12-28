/**
 * One-off: re-download YouTube originals that were saved as WebM (which
 * iPhone's player can't play) as AAC/M4A, and point the job at the new file.
 * The old WebM file is left in storage.
 *
 *   npx -y -p node@22 node --env-file=.env.local --import tsx scripts/reencode-youtube-originals.ts [--dry-run]
 */
import { bucket, db, must } from "@/lib/supabase";
import { fetchYoutubeAudio, youtubeId } from "@/lib/youtube";

async function main() {
  const dry = process.argv.includes("--dry-run");
  const jobs = must(
    await db().from("dub_jobs").select("id, title, source_url, original_path").like("original_path", "%.webm"),
  ) as { id: string; title: string; source_url: string | null; original_path: string }[];
  console.log(`${jobs.length} job(s) with WebM originals`);
  for (const job of jobs) {
    const id = youtubeId(job.source_url ?? "");
    if (!id) { console.log(`skip ${job.id}: no YouTube link`); continue; }
    if (dry) { console.log(`would re-download ${job.id} (${job.title.slice(0, 40)})`); continue; }
    const audio = await fetchYoutubeAudio(id, {
      token: (process.env.APIFY_TOKEN ?? "").trim(),
      maxBytes: 50 * 1024 * 1024,
      maxSeconds: 4 * 3600,
      deadline: Date.now() + 5 * 60_000,
    });
    if (audio.ext === "webm") throw new Error(`still WebM for ${job.id}`);
    const path = `jobs/${job.id}/original.${audio.ext}`;
    must(await bucket().upload(path, audio.bytes, { contentType: audio.contentType, upsert: true }));
    must(await db().from("dub_jobs").update({ original_path: path }).eq("id", job.id).select("id").single());
    console.log(`ok ${job.id}: ${path} (${(audio.bytes.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
