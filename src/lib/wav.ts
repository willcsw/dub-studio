/** Minimal WAV helpers for 16-bit mono PCM. */

export const WAV_HEADER_BYTES = 44;

export function pcmToWav(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const out = new Uint8Array(WAV_HEADER_BYTES + pcm.byteLength);
  const v = new DataView(out.buffer);
  const write = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  write(0, "RIFF");
  v.setUint32(4, 36 + pcm.byteLength, true);
  write(8, "WAVE");
  write(12, "fmt ");
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  write(36, "data");
  v.setUint32(40, pcm.byteLength, true);
  out.set(pcm, WAV_HEADER_BYTES);
  return out;
}

/** PCM bytes of a WAV file this app wrote (fixed 44-byte header). */
export function wavPcm(wav: Uint8Array): Uint8Array {
  return wav.subarray(WAV_HEADER_BYTES);
}

export function pcmSeconds(bytes: number, sampleRate: number) {
  return bytes / (sampleRate * 2);
}
