import { json, withSession } from "@/lib/api";
import { bucket, db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** Redirect to a short-lived link: ?kind=original|output (add &download=1), or ?line=<idx>.
 * Add &format=json to get {url, expiresAt} instead of a redirect (iOS app). */
export const GET = withSession<Ctx>(async (request, { params }) => {
  const { id } = await params;
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const line = url.searchParams.get("line");

  let path: string | null = null;
  let downloadName: string | undefined;
  if (line !== null) {
    const seg = must(
      await db().from("dub_segments").select("tts_path").eq("job_id", id).eq("idx", Number(line)).maybeSingle(),
    ) as { tts_path: string | null } | null;
    path = seg?.tts_path ?? null;
  } else if (kind === "original" || kind === "output") {
    const job = must(
      await db().from("dub_jobs").select("original_path, output_path, title, target_lang").eq("id", id).maybeSingle(),
    ) as { original_path: string | null; output_path: string | null; title: string; target_lang: string } | null;
    path = kind === "original" ? (job?.original_path ?? null) : (job?.output_path ?? null);
    if (job && url.searchParams.has("download")) {
      const base = job.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "dub";
      const ext = path?.match(/\.(\w+)$/)?.[1] ?? "mp3";
      downloadName = `${base}.${kind === "output" ? job.target_lang : "original"}.${ext}`;
    }
  }
  if (!path) return json({ error: "No audio" }, 404);
  const signed = must(
    await bucket().createSignedUrl(path, 3600, downloadName ? { download: downloadName } : undefined),
  ) as { signedUrl: string };
  if (url.searchParams.get("format") === "json") {
    return json({ url: signed.signedUrl, expiresAt: new Date(Date.now() + 3600 * 1000).toISOString() });
  }
  return Response.redirect(signed.signedUrl, 302);
});
