// Audio decoding helpers for the cloud voice. The model streams raw 16-bit PCM
// ('audio/L16;codec=pcm;rate=24000') or returns one complete WAV file. Everything here is plain
// arithmetic on bytes, so it runs (and is tested) without a browser.

import type { SpeechChunk } from '@/contracts';

/** Decoded audio, independent of any AudioContext. One Float32Array per channel, all the same length. */
export interface PcmAudio {
  sampleRate: number;
  channels: Float32Array[];
}

export interface RawFormat {
  sampleRate: number;
  channels: number;
  bitsPerSample: 8 | 16 | 24 | 32;
  float: boolean;
}

export type AudioMime =
  | { kind: 'pcm'; sampleRate: number; channels: number }
  | { kind: 'wav' }
  | { kind: 'other' };

const DEFAULT_RATE = 24_000;
const WAV_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave']);
const PCM_TYPES = new Set(['audio/l16', 'audio/pcm', 'audio/x-pcm', 'audio/raw', 'audio/x-raw']);

export function parseAudioMime(mimeType: string): AudioMime {
  const [type = '', ...rest] = mimeType.toLowerCase().split(';').map((part) => part.trim());
  const params = new Map<string, string>();
  for (const part of rest) {
    const eq = part.indexOf('=');
    if (eq > 0) params.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  if (WAV_TYPES.has(type)) return { kind: 'wav' };
  if (PCM_TYPES.has(type) || params.get('codec') === 'pcm') {
    const rate = Number(params.get('rate'));
    const channels = Number(params.get('channels'));
    return {
      kind: 'pcm',
      sampleRate: Number.isFinite(rate) && rate >= 3000 && rate <= 192_000 ? rate : DEFAULT_RATE,
      channels: Number.isInteger(channels) && channels >= 1 && channels <= 8 ? channels : 1,
    };
  }
  return { kind: 'other' };
}

export function pcmFrames(audio: PcmAudio): number {
  return audio.channels[0]?.length ?? 0;
}

export function pcmDurationSec(audio: PcmAudio): number {
  return audio.sampleRate > 0 ? pcmFrames(audio) / audio.sampleRate : 0;
}

/** Interleaved little-endian samples → one Float32Array per channel in [-1, 1). Trailing partial frames are dropped. */
export function rawToFloat(bytes: Uint8Array, format: RawFormat): Float32Array[] {
  const bytesPerSample = format.bitsPerSample / 8;
  const frameBytes = bytesPerSample * format.channels;
  const frames = Math.floor(bytes.byteLength / frameBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = Array.from({ length: format.channels }, () => new Float32Array(frames));
  for (let frame = 0; frame < frames; frame++) {
    for (let ch = 0; ch < format.channels; ch++) {
      const at = frame * frameBytes + ch * bytesPerSample;
      let sample: number;
      if (format.float) sample = view.getFloat32(at, true);
      else if (format.bitsPerSample === 16) sample = view.getInt16(at, true) / 0x8000;
      else if (format.bitsPerSample === 8) sample = (view.getUint8(at) - 128) / 128;
      else if (format.bitsPerSample === 24) sample = ((view.getInt8(at + 2) << 16) | (view.getUint8(at + 1) << 8) | view.getUint8(at)) / 0x80_0000;
      else sample = view.getInt32(at, true) / 0x8000_0000;
      const channel = out[ch];
      if (channel) channel[frame] = sample;
    }
  }
  return out;
}

/** Raw 16-bit little-endian PCM, as the Gemini voice streams it. */
export function pcm16ToFloat(bytes: Uint8Array, channels = 1): Float32Array[] {
  return rawToFloat(bytes, { sampleRate: DEFAULT_RATE, channels, bitsPerSample: 16, float: false });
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
 * compressed, no data chunk): the caller hands those to the browser's own decoder.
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

/** A complete WAV file → decoded audio; null when it is not an uncompressed WAV. */
export function wavToPcm(data: ArrayBuffer): PcmAudio | null {
  const wav = readWav(new Uint8Array(data));
  if (!wav) return null;
  return { sampleRate: wav.format.sampleRate, channels: rawToFloat(wav.samples, wav.format) };
}

export interface ChunkDecoder {
  /**
   * The samples in this chunk; null when it held no whole sample yet; 'encoded' when it is a
   * compressed format that only the browser can decode.
   */
  decode(chunk: SpeechChunk): PcmAudio | null | 'encoded';
}

/**
 * Decoder for one stream of chunks. It keeps state between chunks: the network may cut a chunk in
 * the middle of a sample, and a streamed WAV carries its header only in the first chunk.
 */
export function createChunkDecoder(): ChunkDecoder {
  let format: RawFormat | null = null;
  let carry: Uint8Array = new Uint8Array(0);

  function decodeRaw(bytes: Uint8Array, fmt: RawFormat): PcmAudio | null {
    let data = bytes;
    if (carry.byteLength > 0) {
      data = new Uint8Array(carry.byteLength + bytes.byteLength);
      data.set(carry, 0);
      data.set(bytes, carry.byteLength);
    }
    const frameBytes = (fmt.bitsPerSample / 8) * fmt.channels;
    const whole = data.byteLength - (data.byteLength % frameBytes);
    carry = data.slice(whole);
    if (whole === 0) return null;
    return { sampleRate: fmt.sampleRate, channels: rawToFloat(data.subarray(0, whole), fmt) };
  }

  function sameFormat(a: RawFormat | null, b: RawFormat): boolean {
    return !!a && a.sampleRate === b.sampleRate && a.channels === b.channels && a.bitsPerSample === b.bitsPerSample && a.float === b.float;
  }

  return {
    decode(chunk) {
      const bytes = new Uint8Array(chunk.data);
      if (bytes.byteLength === 0) return null;
      const mime = parseAudioMime(chunk.mimeType);

      if (isRiffWave(bytes)) {
        const wav = readWav(bytes);
        if (!wav) return 'encoded';
        format = wav.format;
        carry = new Uint8Array(0);
        return decodeRaw(wav.samples, wav.format);
      }
      if (mime.kind === 'pcm') {
        const next: RawFormat = { sampleRate: mime.sampleRate, channels: mime.channels, bitsPerSample: 16, float: false };
        if (!sameFormat(format, next)) carry = new Uint8Array(0);
        format = next;
        return decodeRaw(bytes, next);
      }
      // A WAV that is streamed in pieces: later chunks have no header and continue the first.
      if (mime.kind === 'wav' && format) return decodeRaw(bytes, format);
      return 'encoded';
    },
  };
}
