import { describe, expect, it } from 'vitest';
import {
  createChunkDecoder, isRiffWave, parseAudioMime, pcm16ToFloat, pcmDurationSec, pcmFrames, rawToFloat, readWav, wavToPcm,
} from './pcm';
import type { PcmAudio } from './pcm';
import { PCM_MIME, pcm16Bytes, wavFile } from './testing/audioFixtures';

const samplesOf = (audio: PcmAudio | null | 'encoded', channel = 0): number[] => {
  if (!audio || audio === 'encoded') throw new Error('no audio decoded');
  return Array.from(audio.channels[channel] ?? []);
};

describe('parseAudioMime', () => {
  it('reads the Gemini voice PCM type', () => {
    expect(parseAudioMime('audio/L16;codec=pcm;rate=24000')).toEqual({ kind: 'pcm', sampleRate: 24_000, channels: 1 });
    expect(parseAudioMime('audio/l16; rate=16000; channels=2')).toEqual({ kind: 'pcm', sampleRate: 16_000, channels: 2 });
  });

  it('defaults to 24 kHz mono when the type gives no usable rate', () => {
    expect(parseAudioMime('audio/pcm')).toEqual({ kind: 'pcm', sampleRate: 24_000, channels: 1 });
    expect(parseAudioMime('audio/L16;rate=banana;channels=0')).toEqual({ kind: 'pcm', sampleRate: 24_000, channels: 1 });
  });

  it('recognises WAV and leaves the rest to the browser', () => {
    expect(parseAudioMime('audio/wav')).toEqual({ kind: 'wav' });
    expect(parseAudioMime('Audio/X-WAV')).toEqual({ kind: 'wav' });
    expect(parseAudioMime('audio/mpeg')).toEqual({ kind: 'other' });
    expect(parseAudioMime('')).toEqual({ kind: 'other' });
  });
});

describe('PCM to float', () => {
  it('converts 16-bit little-endian samples to [-1, 1)', () => {
    const [mono] = pcm16ToFloat(new Uint8Array(pcm16Bytes([0, 16384, -16384, 32767, -32768])));
    expect(Array.from(mono ?? [])).toEqual([0, 0.5, -0.5, 32767 / 32768, -1]);
  });

  it('splits interleaved channels and drops a trailing partial frame', () => {
    const bytes = new Uint8Array([...new Uint8Array(pcm16Bytes([100, -100, 200, -200])), 0x7f]);
    const [left, right] = pcm16ToFloat(bytes, 2);
    expect(Array.from(left ?? [])).toEqual([100 / 32768, 200 / 32768]);
    expect(Array.from(right ?? [])).toEqual([-100 / 32768, -200 / 32768]);
  });

  it('reads a view that does not start at the beginning of its buffer', () => {
    const whole = new Uint8Array([0xff, ...new Uint8Array(pcm16Bytes([16384]))]);
    const [mono] = pcm16ToFloat(whole.subarray(1));
    expect(Array.from(mono ?? [])).toEqual([0.5]);
  });

  it('handles 8-bit, 24-bit, 32-bit and float samples', () => {
    const fmt = { sampleRate: 8000, channels: 1 } as const;
    expect(Array.from(rawToFloat(new Uint8Array([128, 255, 0]), { ...fmt, bitsPerSample: 8, float: false })[0] ?? []))
      .toEqual([0, 127 / 128, -1]);
    expect(Array.from(rawToFloat(new Uint8Array([0, 0, 0x40, 0, 0, 0x80]), { ...fmt, bitsPerSample: 24, float: false })[0] ?? []))
      .toEqual([0.5, -1]);
    expect(Array.from(rawToFloat(new Uint8Array([0, 0, 0, 0x40]), { ...fmt, bitsPerSample: 32, float: false })[0] ?? []))
      .toEqual([0.5]);
    const f = new Uint8Array(new Float32Array([0.25, -0.75]).buffer);
    expect(Array.from(rawToFloat(f, { ...fmt, bitsPerSample: 32, float: true })[0] ?? [])).toEqual([0.25, -0.75]);
  });
});

describe('WAV', () => {
  it('reads a 16-bit mono WAV file', () => {
    const audio = wavToPcm(wavFile(pcm16Bytes([16384, -16384, 0]), { sampleRate: 22_050 }));
    expect(audio?.sampleRate).toBe(22_050);
    expect(samplesOf(audio ?? null)).toEqual([0.5, -0.5, 0]);
    expect(pcmFrames(audio as PcmAudio)).toBe(3);
    expect(pcmDurationSec(audio as PcmAudio)).toBeCloseTo(3 / 22_050);
  });

  it('reads stereo and skips chunks it does not know', () => {
    const audio = wavToPcm(wavFile(pcm16Bytes([100, 200, 300, 400]), { channels: 2, extraChunk: true }));
    expect(samplesOf(audio ?? null, 0)).toEqual([100 / 32768, 300 / 32768]);
    expect(samplesOf(audio ?? null, 1)).toEqual([200 / 32768, 400 / 32768]);
  });

  it('accepts a streamed WAV whose header declares no length', () => {
    for (const declared of [0, 0xffff_ffff]) {
      const audio = wavToPcm(wavFile(pcm16Bytes([1, 2, 3, 4]), { declaredDataLength: declared }));
      expect(pcmFrames(audio as PcmAudio)).toBe(4);
    }
  });

  it('reads float WAV', () => {
    const audio = wavToPcm(wavFile(new Float32Array([0.5, -0.25]).buffer, { formatTag: 3, bitsPerSample: 32 }));
    expect(samplesOf(audio ?? null)).toEqual([0.5, -0.25]);
  });

  it('returns null for anything that is not an uncompressed WAV', () => {
    expect(wavToPcm(new ArrayBuffer(0))).toBeNull();
    expect(wavToPcm(pcm16Bytes([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
    expect(wavToPcm(wavFile(pcm16Bytes([1, 2]), { formatTag: 85 }))).toBeNull();
    expect(wavToPcm(wavFile(pcm16Bytes([1, 2])).slice(0, 30))).toBeNull();
    expect(isRiffWave(new Uint8Array(wavFile(pcm16Bytes([1]))))).toBe(true);
    expect(readWav(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('chunk decoder', () => {
  it('decodes raw PCM chunks at the rate the type declares', () => {
    const decoder = createChunkDecoder();
    const audio = decoder.decode({ data: pcm16Bytes([16384, -16384]), mimeType: PCM_MIME });
    expect(audio).toMatchObject({ sampleRate: 24_000 });
    expect(samplesOf(audio)).toEqual([0.5, -0.5]);
  });

  it('carries a sample that the network cut in half over to the next chunk', () => {
    const bytes = new Uint8Array(pcm16Bytes([1000, 2000, 3000, 4000]));
    const decoder = createChunkDecoder();
    const first = decoder.decode({ data: bytes.slice(0, 3).buffer, mimeType: PCM_MIME });
    const second = decoder.decode({ data: bytes.slice(3, 4).buffer, mimeType: PCM_MIME });
    const third = decoder.decode({ data: bytes.slice(4).buffer, mimeType: PCM_MIME });
    expect(samplesOf(first)).toEqual([1000 / 32768]);
    expect(samplesOf(second)).toEqual([2000 / 32768]);
    expect(samplesOf(third)).toEqual([3000 / 32768, 4000 / 32768]);
  });

  it('returns null for a chunk with no whole sample', () => {
    const decoder = createChunkDecoder();
    expect(decoder.decode({ data: new ArrayBuffer(0), mimeType: PCM_MIME })).toBeNull();
    expect(decoder.decode({ data: new Uint8Array([1]).buffer, mimeType: PCM_MIME })).toBeNull();
  });

  it('decodes a complete WAV chunk', () => {
    const decoder = createChunkDecoder();
    const audio = decoder.decode({ data: wavFile(pcm16Bytes([16384]), { sampleRate: 16_000 }), mimeType: 'audio/wav' });
    expect(audio).toMatchObject({ sampleRate: 16_000 });
    expect(samplesOf(audio)).toEqual([0.5]);
  });

  it('treats headerless chunks after a WAV header as the rest of that WAV', () => {
    const decoder = createChunkDecoder();
    const head = decoder.decode({ data: wavFile(pcm16Bytes([100]), { sampleRate: 16_000, declaredDataLength: 0 }), mimeType: 'audio/wav' });
    const rest = decoder.decode({ data: pcm16Bytes([200, 300]), mimeType: 'audio/wav' });
    expect(samplesOf(head)).toEqual([100 / 32768]);
    expect(rest).toMatchObject({ sampleRate: 16_000 });
    expect(samplesOf(rest)).toEqual([200 / 32768, 300 / 32768]);
  });

  it('hands compressed or unknown audio to the browser decoder', () => {
    const decoder = createChunkDecoder();
    expect(decoder.decode({ data: new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer, mimeType: 'audio/mpeg' })).toBe('encoded');
    expect(decoder.decode({ data: pcm16Bytes([1, 2]), mimeType: 'audio/wav' })).toBe('encoded');
    expect(decoder.decode({ data: wavFile(pcm16Bytes([1, 2]), { formatTag: 85 }), mimeType: 'audio/wav' })).toBe('encoded');
  });
});
