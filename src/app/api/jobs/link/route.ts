import { startRunning } from "@/lib/pipeline/engine";
import { isLanguage } from "@/config/languages";
import { config } from "@/config/pipeline";
import { json, readJson, withSession } from "@/lib/api";
import { PipelineError } from "@/lib/errors";
import { createJob } from "@/lib/jobs";
import { downloadAudio } from "@/lib/podcast";
import { bucket, db, must } from "@/lib/supabase";
import { watchUrl, youtubeId } from "@/lib/youtube";

// Downloading a long episode and storing it can take a while.
export const maxDuration = 300;

const MAX_UPLOAD_MB = Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50);

/** Create a job from an episode link: download the audio, store it, start the pipeline. */
export const POST = withSession(async (request, _ctx, session) => {
  const body = await readJson(request);
  const audioUrl = String(body.audioUrl ?? "");
  const title = String(body.title ?? "").trim().slice(0, 200) || "Podcast episode";
  const durationS = body.durationS == null ? null : Number(body.durationS);

  if (!isLanguage(body.sourceLang) || !isLanguage(body.targetLang) || body.sourceLang === body.targetLang) {
    return json({ error: "Choose two different languages." }, 400);
  }
  if (durationS !== null && Number.isFinite(durationS) && durationS > config.maxDurationMin * 60) {
    return json({ error: `This episode is ${Math.round(durationS / 60)} minutes; the limit is ${config.maxDurationMin}.` }, 400);
  }

  // YouTube audio is downloaded by the Transcribe step, so the job can start now.
  const videoId = youtubeId(audioUrl);
  if (videoId) {
    const job = await createJob({
      title,
      createdBy: session.name,
      ownerId: session.memberId,
      sourceLang: body.sourceLang,
      targetLang: body.targetLang,
      fileName: `${videoId}.m4a`,
      contentType: "audio/mp4",
      size: null,
      durationS: null,
      ext: "m4a",
      sourceUrl: watchUrl(videoId),
    });
    await startRunning(job.id);
    return json({ id: job.id });
  }

  let audio;
  try {
    audio = await downloadAudio(audioUrl, MAX_UPLOAD_MB * 1024 * 1024);
  } catch (err) {
    if (err instanceof PipelineError) return json({ error: err.message }, 400);
    throw err;
  }

  const job = await createJob({
    title,
    createdBy: session.name,
    ownerId: session.memberId,
    sourceLang: body.sourceLang,
    targetLang: body.targetLang,
    fileName: audio.fileName.slice(0, 200),
    contentType: audio.contentType,
    size: audio.bytes.byteLength,
    durationS: durationS && Number.isFinite(durationS) ? durationS : null,
    ext: audio.ext,
  });
  try {
    must(await bucket().upload(job.path, audio.bytes, { contentType: audio.contentType, upsert: true }));
  } catch (err) {
    await db().from("dub_jobs").delete().eq("id", job.id);
    throw err;
  }
  await startRunning(job.id);
  return json({ id: job.id });
});
