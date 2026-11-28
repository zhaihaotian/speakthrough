import { describe, expect, it } from 'vitest';
import { readWav } from '../testing/wav';
import { Resampler } from './resample';
import { MAX_CLIP_MS, PcmRing, RATE } from './ring';
import { wavBytes } from './wav';

/** `ms` of a constant value at 16 kHz. */
const block = (ms: number, value = 0.5): Float32Array => new Float32Array((ms * RATE) / 1000).fill(value);

describe('ring buffer: time mapping and clip edges', () => {
  it('maps performance.now() times to exact sample counts', () => {
    const ring = new PcmRing();
    ring.write(block(1000), 1000); // samples 0..16000 cover 0..1000 ms
    expect(ring.latestAt).toBe(1000);
    expect(ring.range(250, 750)).toEqual({ start: 4000, end: 12_000 });
    expect(ring.read({ start: 4000, end: 12_000 })).toHaveLength(8000);
  });

  it('clamps an end in the future to what was written, and a start before the first sample to it', () => {
    const ring = new PcmRing();
    ring.write(block(500), 1500); // audio from 1000 to 1500 ms
    expect(ring.range(900, 1600)).toEqual({ start: 0, end: 8000 });
  });

  it('cuts a range longer than 30 s to its first 30 s', () => {
    const ring = new PcmRing();
    for (let t = 1; t <= 40; t++) ring.write(block(1000), t * 1000);
    const range = ring.range(0, 40_000);
    expect(range).toEqual({ start: 0, end: (MAX_CLIP_MS / 1000) * RATE });
  });

  it('wraps after 90 s and keeps the newest audio in order', () => {
    const ring = new PcmRing(RATE * 2); // 2 s for the test
    ring.write(block(1000, 0.1), 1000);
    ring.write(block(1000, 0.2), 2000);
    ring.write(block(1000, 0.3), 3000);
    expect(ring.oldest).toBe(RATE);
    const range = ring.range(1000, 3000);
    expect(range).toEqual({ start: RATE, end: 3 * RATE });
    const pcm = ring.read(range!);
    expect(pcm[0]).toBe(Math.round(0.2 * 32767));
    expect(pcm[RATE - 1]).toBe(Math.round(0.2 * 32767));
    expect(pcm[RATE]).toBe(Math.round(0.3 * 32767));
    expect(pcm.at(-1)).toBe(Math.round(0.3 * 32767));
  });

  it('returns null for a range that has rolled out of the buffer, or lies after the audio', () => {
    const ring = new PcmRing(RATE * 2);
    for (let t = 1; t <= 5; t++) ring.write(block(1000), t * 1000);
    expect(ring.range(500, 2500)).toBeNull();
    expect(ring.range(2999, 4000)).toBeNull();
    expect(ring.range(3000, 4000)).toEqual({ start: 3 * RATE, end: 4 * RATE });
    expect(ring.range(6000, 7000)).toBeNull();
    expect(ring.range(4000, 4000)).toBeNull();
    expect(new PcmRing().range(0, 1000)).toBeNull();
  });

  it('fills a hole in the audio clock with silence so later times still map exactly', () => {
    const ring = new PcmRing();
    ring.write(block(1000), 1000);
    // The context was suspended for 2 s.
    ring.write(block(1000), 4000);
    expect(ring.total).toBe(4 * RATE);
    const pcm = ring.read(ring.range(1000, 3000)!);
    expect(pcm.every((s) => s === 0)).toBe(true);
    expect(ring.range(3000, 4000)).toEqual({ start: 3 * RATE, end: 4 * RATE });
  });
});

describe('WAV header', () => {
  it('writes 16-bit PCM mono 16 kHz that the app reader parses back', () => {
    const samples = Int16Array.from([0, 1000, -1000, 32767, -32768]);
    const bytes = new Uint8Array(wavBytes(samples, RATE));
    expect(bytes.byteLength).toBe(44 + samples.length * 2);
    const text = (from: number, to: number): string => String.fromCharCode(...bytes.slice(from, to));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 12)).toBe('WAVE');
    expect(text(36, 40)).toBe('data');
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(4, true)).toBe(36 + 10);
    expect(view.getUint32(28, true)).toBe(RATE * 2);
    const wav = readWav(bytes);
    expect(wav?.format).toMatchObject({ sampleRate: RATE, channels: 1 });
    expect(wav?.samples.byteLength).toBe(10);
  });
});

describe('resampler', () => {
  it('turns 48 kHz into 16 kHz across chunk borders without losing or adding samples', () => {
    const r = new Resampler(48_000);
    let total = 0;
    for (let i = 0; i < 10; i++) total += r.push(new Float32Array(1000).fill(0.5)).length;
    expect(total).toBe(Math.floor(10_000 / 3));
    // The one input sample left over joins the next chunk's period: (0.5 + 0.25 + 0.25) / 3.
    expect(r.push(new Float32Array(3).fill(0.25))[0]).toBeCloseTo(1 / 3, 5);
  });

  it('passes 16 kHz through and upsamples 8 kHz', () => {
    expect(new Resampler(16_000).push(Float32Array.from([0.1, 0.2]))).toEqual(Float32Array.from([0.1, 0.2]));
    const up = new Resampler(8000).push(Float32Array.from([0, 1, 0]));
    expect(Array.from(up)).toEqual([0, 0.5, 1, 0.5, 0]);
  });
});
