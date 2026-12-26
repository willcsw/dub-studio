/**
 * A person edits one line's translation. The save only happens if the line
 * hasn't changed since it was read (another editor, or the AI review writing
 * at the same moment); otherwise the person is asked to retry, so comment
 * highlights are never moved twice from the same starting text.
 */
type Texts = { draft_text: string | null; final_text: string | null };

export type LineEditDeps = {
  read(jobId: string, segmentId: string): Promise<Texts | null>;
  /** Write the new text only if the line still holds `before`; false if it changed. */
  writeIfUnchanged(segmentId: string, before: Texts, text: string): Promise<boolean>;
  /** Reset voicing and the final track so the line is re-voiced. */
  revoice(jobId: string): Promise<void>;
  remap(segmentId: string, oldText: string | null, newText: string): Promise<void>;
};

export async function saveLineText(
  jobId: string,
  segmentId: string,
  rawText: string,
  deps: LineEditDeps,
): Promise<"saved" | "conflict" | "not_found"> {
  const text = rawText.trim();
  const before = await deps.read(jobId, segmentId);
  if (!before) return "not_found";
  if (!(await deps.writeIfUnchanged(segmentId, before, text))) return "conflict";
  await deps.revoice(jobId);
  try {
    await deps.remap(segmentId, before.final_text ?? before.draft_text, text);
  } catch (err) {
    console.error(`[line-edit] could not move highlights on ${segmentId}:`, err); // the edit itself is saved
  }
  return "saved";
}
