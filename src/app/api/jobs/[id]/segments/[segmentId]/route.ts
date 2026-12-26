import { json, readJson, withSession } from "@/lib/api";
import { remapSegment } from "@/lib/comments";
import { markLineEdited } from "@/lib/pipeline/engine";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string; segmentId: string }> };

/** A person edits the spoken text of one line; that line gets re-voiced. */
export const PATCH = withSession<Ctx>(async (request, { params }) => {
  const { id, segmentId } = await params;
  const body = await readJson(request);
  if (typeof body.text !== "string" || body.text.length > 2000) return json({ error: "Invalid text" }, 400);
  const text = body.text.trim();
  const before = must(
    await db().from("dub_segments").select("draft_text, final_text").eq("id", segmentId).eq("job_id", id).maybeSingle(),
  ) as { draft_text: string | null; final_text: string | null } | null;
  if (!before) return json({ error: "Not found" }, 404);

  const rows = must(
    await db()
      .from("dub_segments")
      .update({
        final_text: text,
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
  await remapSegment(segmentId, before.final_text ?? before.draft_text, text);
  await markLineEdited(id);
  return json({ segment: rows[0] });
});
