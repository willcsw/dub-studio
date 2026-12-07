import { json, withSession } from "@/lib/api";
import { bucket, db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string }> };

/** Job with its steps and lines. */
export const GET = withSession<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const job = must(await db().from("dub_jobs").select("*").eq("id", id).maybeSingle());
  if (!job) return json({ error: "Not found" }, 404);
  const steps = must(await db().from("dub_steps").select("*").eq("job_id", id).order("position"));
  const segments = [];
  for (let from = 0; ; from += 1000) {
    const page = must(
      await db().from("dub_segments").select("*").eq("job_id", id).order("idx").range(from, from + 999),
    ) as unknown[];
    segments.push(...page);
    if (page.length < 1000) break;
  }
  return json({ job, steps, segments });
});

/** Delete a job, its lines and its files. */
export const DELETE = withSession<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const prefix = `jobs/${id}`;
  for (const folder of [prefix, `${prefix}/lines`]) {
    for (;;) {
      const files = must(await bucket().list(folder, { limit: 1000 })) as { name: string; id: string | null }[];
      const paths = files.filter((f) => f.id).map((f) => `${folder}/${f.name}`);
      if (!paths.length) break;
      must(await bucket().remove(paths));
    }
  }
  must(await db().from("dub_jobs").delete().eq("id", id));
  return json({ ok: true });
});
