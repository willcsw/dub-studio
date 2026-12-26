import assert from "node:assert/strict";
import { test } from "node:test";
import type { SegmentRow } from "./pipeline/types";
import { displayedTarget, filterLines, isLong, lineCounts } from "./transcript";

let n = 0;
const seg = (over: Partial<SegmentRow> = {}): SegmentRow => ({
  id: `s${n++}`, job_id: "j", idx: n, start_s: 10, end_s: 13, speaker: null,
  source_text: "原文", draft_text: "черновик", final_text: null,
  review_status: "ok", review_note: null, human_edited: false,
  tts_status: null, tts_path: null, tts_duration_s: null, tts_speed: null, updated_at: "",
  ...over,
});

test("displayed target falls back from reviewed text to the draft to nothing", () => {
  assert.equal(displayedTarget(seg({ final_text: "итог", draft_text: "черновик" })), "итог");
  assert.equal(displayedTarget(seg({ final_text: null, draft_text: "черновик" })), "черновик");
  assert.equal(displayedTarget(seg({ final_text: null, draft_text: null })), null);
});

test("a voiced line is too long only when it overruns its slot by more than 0.3 s", () => {
  assert.equal(isLong(seg({ tts_status: "done", tts_duration_s: 3.5 })), true);
  assert.equal(isLong(seg({ tts_status: "done", tts_duration_s: 3.2 })), false);
  assert.equal(isLong(seg({ tts_status: null, tts_duration_s: 9 })), false);
});

test("filters pick the right lines and counts match", () => {
  const lines = [
    seg({ review_status: "flagged" }),
    seg({ review_status: "fixed" }),
    seg({ review_status: "fixed", human_edited: true }),
    seg({ tts_status: "done", tts_duration_s: 5 }),
    seg(),
  ];
  assert.equal(filterLines(lines, "all").length, 5);
  assert.deepEqual(filterLines(lines, "flagged"), [lines[0]]);
  assert.deepEqual(filterLines(lines, "fixed"), [lines[1], lines[2]]);
  assert.deepEqual(filterLines(lines, "long"), [lines[3]]);
  assert.deepEqual(filterLines(lines, "edited"), [lines[2]]);
  assert.deepEqual(lineCounts(lines), { flagged: 1, fixed: 2, long: 1, edited: 1 });
});
