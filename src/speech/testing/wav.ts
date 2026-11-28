// Reads the header of an uncompressed WAV file: the tests check the clips the microphone cuts.

export interface RawFormat {
  sampleRate: number;
  channels: number;
  bitsPerSample: 8 | 16 | 24 | 32;
  float: boolean;
}

const fourCc = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);

export function isRiffWave(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && fourCc(bytes, 0) === 'RIFF' && fourCc(bytes, 8) === 'WAVE';
}

export interface WavFile {
  format: RawFormat;
  /** The sample bytes of the data chunk (a view into the input, not a copy). */
  samples: Uint8Array;
}

/**
 * Reads the header of an uncompressed WAV file. Returns null for anything else (not RIFF/WAVE,
 * compressed, no data chunk).
 */
export function readWav(bytes: Uint8Array): WavFile | null {
  if (!isRiffWave(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let format: RawFormat | null = null;
  let at = 12;
  while (at + 8 <= bytes.byteLength) {
    const id = fourCc(bytes, at);
    const declared = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= bytes.byteLength) {
      let tag = view.getUint16(body, true);
      const channels = view.getUint16(body + 2, true);
      const sampleRate = view.getUint32(body + 4, true);
      const bits = view.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE keeps the real tag in the first two bytes of the sub-format GUID.
      if (tag === 0xfffe && body + 26 <= bytes.byteLength) tag = view.getUint16(body + 24, true);
      const float = tag === 3;
      const supported = (tag === 1 && (bits === 8 || bits === 16 || bits === 24 || bits === 32)) || (float && bits === 32);
      if (!supported || channels < 1 || channels > 8 || sampleRate < 3000 || sampleRate > 192_000) return null;
      format = { sampleRate, channels, bitsPerSample: bits as RawFormat['bitsPerSample'], float };
    } else if (id === 'data') {
      if (!format) return null;
      // Streamed WAVs declare a length of 0 or 0xFFFFFFFF: take whatever is there.
      const available = bytes.byteLength - body;
      const length = declared === 0 || declared > available ? available : declared;
      return { format, samples: bytes.subarray(body, body + length) };
    }
    // Chunks are padded to an even length.
    at = body + declared + (declared % 2);
  }
  return null;
}
