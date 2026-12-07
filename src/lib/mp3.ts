/**
 * MP3 encoding in plain JavaScript (Vercel functions have no ffmpeg).
 *
 * The finished dub is stored as MP3, not WAV: 24 kHz mono WAV is ~2.9 MB per
 * minute, so anything over ~17 minutes passes Supabase's 50 MB free-plan file
 * limit. At 64 kbps mono, MP3 is ~0.5 MB per minute.
 */
const FRAME = 1152 * 8; // samples per encode call (a multiple of the MP3 frame size)

/** Encode 16-bit little-endian mono PCM to MP3. */
export async function pcmToMp3(pcm: Uint8Array, sampleRate: number, kbps = 64): Promise<Uint8Array> {
  // Dynamic import: only the package's ES-module build exports the encoder.
  const { Mp3Encoder } = await import("@breezystack/lamejs");

  // Copy into an aligned buffer so it can be read as 16-bit samples.
  const samples = new Int16Array(pcm.byteLength >> 1);
  new Uint8Array(samples.buffer).set(pcm.subarray(0, samples.length * 2));

  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  // The encoder returns Int8Array chunks (despite its types) and reuses its
  // buffer, so copy each chunk's bytes.
  const push = (c: ArrayBufferView) =>
    c.byteLength && chunks.push(new Uint8Array(c.buffer, c.byteOffset, c.byteLength).slice());
  for (let i = 0; i < samples.length; i += FRAME) {
    push(encoder.encodeBuffer(samples.subarray(i, i + FRAME)));
  }
  push(encoder.flush());

  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}
