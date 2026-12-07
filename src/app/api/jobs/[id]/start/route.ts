import { json, withSession } from "@/lib/api";
import { bucket, db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** Called after the browser finishes uploading: check the file, start the pipeline. */
export const POST = withSession<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const job = must(await db().from("dub_jobs").select("status, original_path").eq("id", id).maybeSingle()) as {
    status: string;
    original_path: string | null;
  } | null;
  if (!job) return json({ error: "Not found" }, 404);
  if (job.status !== "uploading") return json({ ok: true });
  const uploaded = job.original_path
    ? (await bucket().exists(job.original_path).catch(() => ({ data: false }))).data
    : false;
  if (!uploaded) {
    return json({ error: "The upload didn't arrive. Please try again." }, 409);
  }
  must(await db().from("dub_jobs").update({ status: "running" }).eq("id", id));
  return json({ ok: true });
});
