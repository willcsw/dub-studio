import type { LanguageCode } from "@/config/languages";
import type { StepName } from "@/config/pipeline";

export type JobStatus = "uploading" | "running" | "paused" | "done";
export type StepStatus = "pending" | "running" | "done" | "failed";

export type Job = {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  title: string;
  source_lang: LanguageCode;
  target_lang: LanguageCode;
  voice_id: string | null;
  status: JobStatus;
  original_path: string | null;
  original_name: string | null;
  original_mime: string | null;
  original_bytes: number | null;
  duration_s: number | null;
  output_path: string | null;
  lease_until: string | null;
  run_token: string | null;
  source_url: string | null;
};

export type Step = {
  job_id: string;
  step: StepName;
  position: number;
  status: StepStatus;
  attempts: number;
  error: string | null;
  next_attempt_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  meta: Record<string, unknown>;
};

export type SegmentRow = {
  id: string;
  job_id: string;
  idx: number;
  start_s: number;
  end_s: number;
  speaker: string | null;
  source_text: string;
  draft_text: string | null;
  final_text: string | null;
  review_status: "ok" | "fixed" | "flagged" | null;
  review_note: string | null;
  human_edited: boolean;
  tts_status: "done" | "skipped" | null;
  tts_path: string | null;
  tts_duration_s: number | null;
  tts_speed: number | null;
  updated_at: string;
};

/** What a step handler reports after one unit of work. */
export type StepResult = { done: boolean; meta?: Record<string, unknown> };

export type StepContext = {
  job: Job;
  /** Epoch ms after which the handler should stop starting new work. */
  deadline: number;
  /** What this step saved so far (its checkpoint), e.g. the translation glossary. */
  meta: Record<string, unknown>;
};

/** Names and terms collected before translation, so they're rendered the same way throughout. */
export type Glossary = {
  summary: string;
  terms: { source: string; target: string; note: string }[];
};
