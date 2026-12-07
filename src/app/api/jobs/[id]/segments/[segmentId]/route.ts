import { json, readJson, withSession } from "@/lib/api";
import { markLineEdited } from "@/lib/pipeline/engine";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string; segmentId: string }> };

/** A person edits the spoken text of one line; that line gets re-voiced. */
export const PATCH = withSession<Ctx>(async (request, { params }) => {
  const { id, segmentId } = await params;
  const body = await readJson(request);
  if (typeof body.text !== "string" || body.text.length > 2000) return json({ error: "Invalid text" }, 400);

  const rows = must(
    await db()
      .from("dub_segments")
      .update({
        final_text: body.text.trim(),
        human_edited: true,
        tts_status: null,
        tts_path: null,
        tts_duration_s: null,
        tts_speed: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", segmentId)
      .eq("job_id", id)
      .select("*"),
  ) as unknown[];
  if (!rows.length) return json({ error: "Not found" }, 404);
  await markLineEdited(id);
  return json({ segment: rows[0] });
});
