import { json, readJson, withSession } from "@/lib/api";
import { remapSegment } from "@/lib/comments";
import { saveLineText } from "@/lib/line-edit";
import { markLineEdited } from "@/lib/pipeline/engine";
import { db, must } from "@/lib/supabase";

type Ctx = { params: Promise<{ id: string; segmentId: string }> };

const UUID = /^[0-9a-f-]{36}$/;

/** A person edits the spoken text of one line; that line gets re-voiced. */
export const PATCH = withSession<Ctx>(async (request, { params }) => {
  const { id, segmentId } = await params;
  const body = await readJson(request);
  if (typeof body.text !== "string" || body.text.length > 2000) return json({ error: "Invalid text" }, 400);
  if (!UUID.test(id) || !UUID.test(segmentId)) return json({ error: "Not found" }, 404);

  const result = await saveLineText(id, segmentId, body.text, {
    async read(jobId, segId) {
      return must(
        await db().from("dub_segments").select("draft_text, final_text").eq("id", segId).eq("job_id", jobId).maybeSingle(),
      ) as { draft_text: string | null; final_text: string | null } | null;
    },
    async writeIfUnchanged(segId, before, text) {
      let q = db()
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
        .eq("id", segId);
      q = before.final_text === null ? q.is("final_text", null) : q.eq("final_text", before.final_text);
      q = before.draft_text === null ? q.is("draft_text", null) : q.eq("draft_text", before.draft_text);
      return (must(await q.select("id")) as unknown[]).length > 0;
    },
    revoice: markLineEdited,
    remap: remapSegment,
  });

  if (result === "not_found") return json({ error: "Not found" }, 404);
  if (result === "conflict") return json({ error: "This line changed while you were editing. Reload the page and try again." }, 409);
  const segment = must(await db().from("dub_segments").select("*").eq("id", segmentId).single());
  return json({ segment });
});
