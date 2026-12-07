import { isLanguage } from "@/config/languages";
import { STEPS, config } from "@/config/pipeline";
import { json, readJson, withSession } from "@/lib/api";
import { bucket, db, must } from "@/lib/supabase";

/** List recent jobs. */
export const GET = withSession(async (_req, _ctx, session) => {
  const jobs = must(
    await db()
      .from("dub_jobs")
      .select("id, created_at, created_by, title, source_lang, target_lang, status, duration_s")
      .neq("status", "uploading")
      .order("created_at", { ascending: false })
      .limit(100),
  );
  return json({ jobs, me: session.name });
});

const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50);

/** Create a job and return a signed URL the browser uploads the file to. */
export const POST = withSession(async (request, _ctx, session) => {
  const body = await readJson(request);
  const title = String(body.title ?? "").trim().slice(0, 200);
  const fileName = String(body.fileName ?? "").slice(0, 200);
  const contentType = String(body.contentType ?? "");
  const size = Number(body.size);
  const durationS = body.durationS == null ? null : Number(body.durationS);

  if (!title) return json({ error: "Please give the job a title." }, 400);
  if (!isLanguage(body.sourceLang) || !isLanguage(body.targetLang) || body.sourceLang === body.targetLang) {
    return json({ error: "Choose two different languages." }, 400);
  }
  if (!/^(audio|video)\//.test(contentType)) return json({ error: "Please upload an audio or video file." }, 400);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_MB * 1024 * 1024) {
    return json({ error: `Files must be under ${MAX_UPLOAD_MB} MB.` }, 400);
  }
  if (durationS !== null && Number.isFinite(durationS) && durationS > config.maxDurationMin * 60) {
    return json({ error: `Files must be under ${config.maxDurationMin} minutes.` }, 400);
  }

  const job = must(
    await db()
      .from("dub_jobs")
      .insert({
        title,
        created_by: session.name,
        source_lang: body.sourceLang,
        target_lang: body.targetLang,
        original_name: fileName,
        original_mime: contentType,
        original_bytes: size,
        duration_s: durationS && Number.isFinite(durationS) ? durationS : null,
      })
      .select("id")
      .single(),
  ) as { id: string };

  must(
    await db()
      .from("dub_steps")
      .insert(STEPS.map((step, position) => ({ job_id: job.id, step, position }))),
  );

  const ext = (fileName.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "bin").toLowerCase();
  const path = `jobs/${job.id}/original.${ext}`;
  must(await db().from("dub_jobs").update({ original_path: path }).eq("id", job.id));
  const upload = must(await bucket().createSignedUploadUrl(path)) as { signedUrl: string };

  return json({ id: job.id, uploadUrl: upload.signedUrl });
});
