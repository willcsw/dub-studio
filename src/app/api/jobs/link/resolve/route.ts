import { json, readJson, withSession } from "@/lib/api";
import { PipelineError } from "@/lib/errors";
import { resolveLink } from "@/lib/podcast";

export const maxDuration = 60;

/** Look up a podcast link and list its episodes. */
export const POST = withSession(async (request) => {
  const body = await readJson(request);
  try {
    return json(await resolveLink(String(body.url ?? "")));
  } catch (err) {
    if (err instanceof PipelineError) return json({ error: err.message }, 400);
    throw err;
  }
});
