// Builders for audio bytes used by tests.

import type { SpeechChunk } from '@/contracts';

export const PCM_MIME = 'audio/L16;codec=pcm;rate=24000';

/** Raw 16-bit little-endian PCM bytes for the given sample values (-32768…32767). */
export function pcm16Bytes(samples: number[]): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  samples.forEach((s, i) => { view.setInt16(i * 2, s, true); });
  return buffer;
}

/** A PCM chunk lasting `ms` at 24 kHz, filled with one sample value. */
export function pcmChunk(ms: number, value = 1000): SpeechChunk {
  const frames = Math.round((24_000 * ms) / 1000);
  return { data: pcm16Bytes(new Array<number>(frames).fill(value)), mimeType: PCM_MIME };
}

export interface WavOptions {
  sampleRate?: number;
  channels?: number;
  /** 1 = integer PCM, 3 = IEEE float, anything else = a compressed format. */
  formatTag?: number;
  bitsPerSample?: number;
  /** Value written in the data chunk's length field (default: the real length). */
  declaredDataLength?: number;
  /** Extra chunk placed before `data`, to prove unknown chunks are skipped. */
  extraChunk?: boolean;
}

/** A WAV file around the given sample bytes. */
export function wavFile(samples: ArrayBuffer, options: WavOptions = {}): ArrayBuffer {
  const { sampleRate = 24_000, channels = 1, formatTag = 1, bitsPerSample = 16, extraChunk = false } = options;
  const data = new Uint8Array(samples);
  const extra = extraChunk ? 8 + 4 : 0;
  const total = 12 + 24 + extra + 8 + data.byteLength;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  const tag = (at: number, text: string): void => { for (let i = 0; i < 4; i++) out[at + i] = text.charCodeAt(i); };
  tag(0, 'RIFF');
  view.setUint32(4, total - 8, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, formatTag, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, (sampleRate * channels * bitsPerSample) / 8, true);
  view.setUint16(32, (channels * bitsPerSample) / 8, true);
  view.setUint16(34, bitsPerSample, true);
  let at = 36;
  if (extraChunk) {
    tag(at, 'LIST');
    view.setUint32(at + 4, 3, true); // odd length: padded to 4
    at += 12;
  }
  tag(at, 'data');
  view.setUint32(at + 4, options.declaredDataLength ?? data.byteLength, true);
  out.set(data, at + 8);
  return out.buffer;
}
