/**
 * Runs the pipeline one chunk at a time. Each call to advanceJob():
 *   1. takes a short lease on the job (so two tabs can't run it at once),
 *   2. finds the first step that isn't done,
 *   3. runs it until it finishes or the time budget is used up,
 *   4. records the result on the step row (the checkpoint) and releases the lease.
 *
 * A queue drives it on the server (see runner.ts); startRunning() starts that
 * chain whenever a job becomes running. If anything
 * fails, the step is marked failed with its error; temporary errors are
 * retried automatically a few times, then the job pauses for a person to
 * press Retry.
 */
import { STEPS, config, LEASE_MS, WORK_BUDGET_MS, type StepName } from "@/config/pipeline";
import { PipelineError, errorMessage } from "@/lib/errors";
import { markJobAnchorsLost, remapSegment } from "@/lib/comments";
import { enqueue } from "@/lib/pipeline/queue";
import { handlers } from "@/lib/pipeline/steps";
import type { Job, Step } from "@/lib/pipeline/types";
import { db, must } from "@/lib/supabase";

export type AdvanceResult =
  | { state: "busy"; waitMs: number }
  | { state: "idle"; status: Job["status"] }
  | { state: "waiting"; step: StepName; waitMs: number }
  | { state: "progress"; step: StepName; done: boolean }
  | { state: "failed"; step: StepName; error: string; willRetry: boolean };

const iso = (ms: number) => new Date(ms).toISOString();

async function acquireLease(jobId: string): Promise<Job | null> {
  const nowIso = iso(Date.now());
  const rows = must(
    await db()
      .from("dub_jobs")
      .update({ lease_until: iso(Date.now() + LEASE_MS) })
      .eq("id", jobId)
      .eq("status", "running")
      .or(`lease_until.is.null,lease_until.lt.${nowIso}`)
      .select("*"),
  ) as Job[];
  return rows[0] ?? null;
}

async function releaseLease(jobId: string) {
  await db().from("dub_jobs").update({ lease_until: null, updated_at: iso(Date.now()) }).eq("id", jobId);
}

async function updateStep(jobId: string, step: StepName, patch: Partial<Step>) {
  must(await db().from("dub_steps").update(patch).eq("job_id", jobId).eq("step", step));
}

export async function advanceJob(jobId: string): Promise<AdvanceResult> {
  const started = Date.now();
  const job = await acquireLease(jobId);
  if (!job) {
    const current = must(await db().from("dub_jobs").select("status").eq("id", jobId).maybeSingle()) as
      | Pick<Job, "status">
      | null;
    if (!current) throw new Error("Job not found");
    if (current.status !== "running") return { state: "idle", status: current.status };
    return { state: "busy", waitMs: 5000 };
  }

  try {
    const steps = must(
      await db().from("dub_steps").select("*").eq("job_id", jobId).order("position"),
    ) as Step[];
    const step = steps.find((s) => s.status !== "done");

    if (!step) {
      must(await db().from("dub_jobs").update({ status: "done" }).eq("id", jobId));
      return { state: "idle", status: "done" };
    }
    if (step.status === "failed") {
      must(await db().from("dub_jobs").update({ status: "paused" }).eq("id", jobId));
      return { state: "failed", step: step.step, error: step.error ?? "Failed", willRetry: false };
    }
    if (step.next_attempt_at && Date.parse(step.next_attempt_at) > Date.now()) {
      return { state: "waiting", step: step.step, waitMs: Date.parse(step.next_attempt_at) - Date.now() };
    }

    await updateStep(jobId, step.step, {
      status: "running",
      started_at: step.started_at ?? iso(Date.now()),
      next_attempt_at: null,
    });

    try {
      const result = await handlers[step.step]({ job, deadline: started + WORK_BUDGET_MS, meta: step.meta ?? {} });
      const meta = { ...step.meta, ...(result.meta ?? {}) };
      if (result.done) {
        await updateStep(jobId, step.step, {
          status: "done",
          error: null,
          attempts: 0,
          finished_at: iso(Date.now()),
          meta,
        });
        const last = step.step === STEPS[STEPS.length - 1];
        if (last) must(await db().from("dub_jobs").update({ status: "done" }).eq("id", jobId));
      } else {
        await updateStep(jobId, step.step, { status: "pending", error: null, meta });
      }
      return { state: "progress", step: step.step, done: result.done };
    } catch (err) {
      const attempts = step.attempts + 1;
      const retryable = err instanceof PipelineError && err.retryable && attempts < config.maxAutoAttempts;
      const message = errorMessage(err);
      console.error(`[pipeline] job ${jobId} step ${step.step} attempt ${attempts}:`, message);
      if (retryable) {
        const wait = Math.min(60_000, (err as PipelineError).retryAfterMs ?? 5000 * 2 ** (attempts - 1));
        await updateStep(jobId, step.step, {
          status: "pending",
          attempts,
          error: `${message} (retrying automatically)`,
          next_attempt_at: iso(Date.now() + wait),
        });
      } else {
        await updateStep(jobId, step.step, { status: "failed", attempts, error: message });
        must(await db().from("dub_jobs").update({ status: "paused" }).eq("id", jobId));
      }
      return { state: "failed", step: step.step, error: message, willRetry: retryable };
    }
  } finally {
    await releaseLease(jobId);
  }
}

/* ------------------------------------------------------------------ */
/* Starting the server-side chain                                       */
/* ------------------------------------------------------------------ */

/**
 * Mark a job running and start a fresh queue chain for it. The new token
 * retires any chain already running for this job.
 */
export async function startRunning(jobId: string, patch: Record<string, unknown> = {}) {
  const token = crypto.randomUUID();
  must(await db().from("dub_jobs").update({ ...patch, status: "running", run_token: token }).eq("id", jobId));
  await enqueue({ jobId, token, seq: 0 });
}

/** Restart the chain of a job that is already running but stuck. */
export async function kickJob(jobId: string) {
  const token = crypto.randomUUID();
  must(await db().from("dub_jobs").update({ run_token: token }).eq("id", jobId).eq("status", "running"));
  await enqueue({ jobId, token, seq: 0 });
}

/* ------------------------------------------------------------------ */
/* Retry and redo                                                       */
/* ------------------------------------------------------------------ */

/** Continue a failed step from where it stopped (keeps finished lines). */
export async function retryStep(jobId: string, step: StepName) {
  await updateStep(jobId, step, { status: "pending", attempts: 0, error: null, next_attempt_at: null });
  await startRunning(jobId);
}

/**
 * Throw away a step's results (and everything after it) and run it again.
 * Human edits are kept unless the translation itself is redone.
 */
export async function redoFrom(jobId: string, step: StepName) {
  const from = STEPS.indexOf(step);
  const seg = () => db().from("dub_segments");
  const clearTts = { tts_status: null, tts_path: null, tts_duration_s: null, tts_speed: null };

  if (step === "transcribe") {
    await markJobAnchorsLost(jobId); // their lines are about to be deleted
    must(await seg().delete().eq("job_id", jobId));
  } else if (step === "translate") {
    await markJobAnchorsLost(jobId, "target"); // the new translation is unrelated text
    must(
      await seg()
        .update({ draft_text: null, final_text: null, review_status: null, review_note: null, human_edited: false, ...clearTts })
        .eq("job_id", jobId),
    );
  } else if (step === "review") {
    // Lines fall back from the reviewed text to the draft until review reruns.
    // Each line is reset only if it still holds what was read, so a person
    // editing at the same moment isn't overwritten and highlights move once.
    const reviewed = must(
      await seg().select("id, draft_text, final_text").eq("job_id", jobId).eq("human_edited", false).not("final_text", "is", null),
    ) as { id: string; draft_text: string | null; final_text: string }[];
    for (const r of reviewed) {
      const reset = must(
        await seg()
          .update({ final_text: null, review_status: null, review_note: null, ...clearTts })
          .eq("id", r.id)
          .eq("human_edited", false)
          .eq("final_text", r.final_text)
          .select("id"),
      ) as unknown[];
      if (reset.length) await remapSegment(r.id, r.final_text, r.draft_text).catch((err) => console.error(`[redo] remap ${r.id}:`, err));
    }
    must(
      await seg()
        .update({ review_status: null, review_note: null, ...clearTts })
        .eq("job_id", jobId)
        .eq("human_edited", false)
        .is("final_text", null),
    );
    must(await seg().update(clearTts).eq("job_id", jobId).eq("human_edited", true));
  } else if (step === "synthesize") {
    must(await seg().update(clearTts).eq("job_id", jobId));
  }

  for (const s of STEPS.slice(from)) {
    await updateStep(jobId, s, {
      status: "pending",
      attempts: 0,
      error: null,
      next_attempt_at: null,
      started_at: null,
      finished_at: null,
      meta: {},
    });
  }
  await startRunning(jobId, { output_path: null });
}

/** After a person edits a line: re-voice it and rebuild the final track. */
export async function markLineEdited(jobId: string) {
  for (const s of ["synthesize", "assemble"] as const) {
    await updateStep(jobId, s, { status: "pending", attempts: 0, error: null, next_attempt_at: null });
  }
  const job = must(await db().from("dub_jobs").select("status").eq("id", jobId).single()) as Pick<Job, "status">;
  if (job.status !== "uploading") await startRunning(jobId);
}
