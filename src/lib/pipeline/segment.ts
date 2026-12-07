/**
 * Turn ElevenLabs word timings into dubbing lines: break at sentence ends,
 * long pauses, speaker changes, or when a line gets too long.
 */
import type { SttWord } from "@/lib/providers/elevenlabs";

export type Segment = { start: number; end: number; speaker: string | null; text: string };

const SENTENCE_END = /[.!?…。！？]["'”’»）)]*$/;
const PAUSE_BREAK_S = 0.8;
const MIN_SENTENCE_S = 1.0;
const MAX_LINE_S = 12;

export function buildSegments(words: SttWord[]): Segment[] {
  const out: Segment[] = [];
  let cur = null as Segment | null;
  let pending = ""; // spacing between words, added only if another word follows

  const flush = () => {
    if (cur && cur.text.trim()) out.push({ ...cur, text: cur.text.trim() });
    cur = null;
    pending = "";
  };

  for (const w of words) {
    if (w.type === "audio_event") continue;
    if (w.type === "spacing") {
      if (cur) pending += w.text;
      continue;
    }
    const start: number = w.start ?? cur?.end ?? 0;
    const end: number = w.end ?? start;
    const speaker = w.speaker_id ?? null;

    if (cur) {
      const c: Segment = cur;
      const gap = start - c.end;
      const breakHere =
        gap >= PAUSE_BREAK_S ||
        (speaker !== null && c.speaker !== null && speaker !== c.speaker) ||
        end - c.start > MAX_LINE_S ||
        (SENTENCE_END.test(c.text.trim()) && c.end - c.start >= MIN_SENTENCE_S);
      if (breakHere) flush();
    }

    if (!cur) {
      cur = { start, end, speaker, text: w.text };
    } else {
      cur.text += pending + w.text;
      cur.end = end;
    }
    pending = "";
  }
  flush();
  return out;
}
