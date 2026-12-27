import { isLanguage } from "@/config/languages";
import { config, type StepName } from "@/config/pipeline";
import { json, readJson, withSession } from "@/lib/api";
import { stepInfo } from "@/lib/app-config";
import { createJob } from "@/lib/jobs";
import type { StepStatus } from "@/lib/pipeline/types";
import { bucket, db, must } from "@/lib/supabase";

/** List recent jobs. */
export const GET = withSession(async () => {
  const jobs = (must(
    await db()
      .from("dub_jobs")
      .select("id, created_at, created_by, title, source_lang, target_lang, status, duration_s")
      .neq("status", "uploading")
      .order("created_at", { ascending: false })
      .limit(100),
  ) ?? []);
  const steps = jobs.length
    ? (must(
        await db()
          .from("dub_steps")
          .select("job_id, step, status, position")
          .in("job_id", jobs.map((j) => j.id)),
      ) as { job_id: string; step: StepName; status: StepStatus; position: number }[])
    : [];
  return json({
    jobs: jobs.map((j) => ({ ...j, ...stepInfo(steps.filter((s) => s.job_id === j.id)) })),
  });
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

  const job = await createJob({
    title,
    createdBy: session.name,
    ownerId: session.memberId,
    sourceLang: body.sourceLang,
    targetLang: body.targetLang,
    fileName,
    contentType,
    size,
    durationS: durationS && Number.isFinite(durationS) ? durationS : null,
    ext: (fileName.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "bin").toLowerCase(),
  });
  const upload = must(await bucket().createSignedUploadUrl(job.path)) as { signedUrl: string };

  return json({ id: job.id, uploadUrl: upload.signedUrl });
});
