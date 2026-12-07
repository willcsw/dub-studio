import { STEPS, type StepName } from "@/config/pipeline";
import { json, readJson, withSession } from "@/lib/api";
import { redoFrom, retryStep } from "@/lib/pipeline/engine";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** { step, mode: "retry" } continues a failed step; { step, mode: "redo" } reruns it from scratch. */
export const POST = withSession<Ctx>(async (request, { params }) => {
  const { id } = await params;
  const body = await readJson(request);
  const step = body.step as StepName;
  if (!STEPS.includes(step)) return json({ error: "Unknown step" }, 400);

  const job = must(await db().from("dub_jobs").select("status, lease_until").eq("id", id).maybeSingle()) as {
    status: string;
    lease_until: string | null;
  } | null;
  if (!job) return json({ error: "Not found" }, 404);
  if (job.status === "uploading") return json({ error: "The file hasn't finished uploading." }, 409);
  if (job.lease_until && Date.parse(job.lease_until) > Date.now()) {
    return json({ error: "A step is running right now. Try again when it finishes." }, 409);
  }

  if (body.mode === "redo") await redoFrom(id, step);
  else await retryStep(id, step);
  return json({ ok: true });
});
