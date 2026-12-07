import { json, withSession } from "@/lib/api";
import { advanceJob } from "@/lib/pipeline/engine";

// Each call works for up to ~4 minutes, then returns so the browser can call again.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export const POST = withSession<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  return json(await advanceJob(id));
});
