import { languages } from "@/config/languages";
import { config, type StepName } from "@/config/pipeline";
import type { StepStatus } from "@/lib/pipeline/types";

/** Public settings the iOS app reads before sign-in. */
export function appConfig() {
  return {
    languages: Object.entries(languages).map(([code, l]) => ({ code, label: l.label })),
    maxUploadMb: Number(process.env.NEXT_PUBLIC_MAX_UPLOAD_MB ?? 50),
    maxDurationMin: config.maxDurationMin,
    minAppVersion: process.env.IOS_MIN_APP_VERSION || "1.0.0",
  };
}

/** Where a job is in the pipeline: first unfinished step, and the failed one if any. */
export function stepInfo(steps: { step: StepName; status: StepStatus; position: number }[]): {
  current_step: StepName | null;
  failed_step: StepName | null;
} {
  const ordered = [...steps].sort((a, b) => a.position - b.position);
  return {
    current_step: ordered.find((s) => s.status !== "done")?.step ?? null,
    failed_step: ordered.find((s) => s.status === "failed")?.step ?? null,
  };
}
