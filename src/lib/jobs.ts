import type { LanguageCode } from "@/config/languages";
import { STEPS } from "@/config/pipeline";
import { db, must } from "@/lib/supabase";

/** Create a job (status "uploading") with its step rows and original-file path. */
export async function createJob(opts: {
  title: string;
  createdBy: string;
  ownerId: string | null;
  sourceLang: LanguageCode;
  targetLang: LanguageCode;
  fileName: string;
  contentType: string;
  size: number | null;
  durationS: number | null;
  ext: string;
  /** A link Transcribe downloads the audio from (YouTube) instead of an upload. */
  sourceUrl?: string;
}): Promise<{ id: string; path: string }> {
  const job = must(
    await db()
      .from("dub_jobs")
      .insert({
        title: opts.title,
        created_by: opts.createdBy,
        owner_id: opts.ownerId,
        source_lang: opts.sourceLang,
        target_lang: opts.targetLang,
        original_name: opts.fileName,
        original_mime: opts.contentType,
        original_bytes: opts.size,
        duration_s: opts.durationS,
        source_url: opts.sourceUrl ?? null,
      })
      .select("id")
      .single(),
  ) as { id: string };

  must(
    await db()
      .from("dub_steps")
      .insert(STEPS.map((step, position) => ({ job_id: job.id, step, position }))),
  );

  const path = `jobs/${job.id}/original.${opts.ext}`;
  must(await db().from("dub_jobs").update({ original_path: path }).eq("id", job.id));
  return { id: job.id, path };
}
