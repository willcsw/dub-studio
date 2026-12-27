import { advanceJob } from "@/lib/pipeline/engine";
import { enqueue } from "@/lib/pipeline/queue";
import type { RunnerDeps } from "@/lib/pipeline/runner";
import { db, must } from "@/lib/supabase";

/** What a queue chunk needs to run; shared by the queue route and test mode. */
export const runnerDeps: RunnerDeps = {
  async currentToken(jobId) {
    const row = must(await db().from("dub_jobs").select("run_token").eq("id", jobId).maybeSingle()) as {
      run_token: string | null;
    } | null;
    return row ? (row.run_token ?? "") : null;
  },
  advance: advanceJob,
  enqueue,
};
