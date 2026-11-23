import { describe, expect, it } from 'vitest';
import type { PcmAudio } from './pcm';
import { createStretcher, needsStretch, stretchSpeech } from './stretch';

const RATE = 24_000;

function sine(freq: number, seconds: number, amplitude = 0.5, sampleRate = RATE): Float32Array {
  const out = new Float32Array(Math.round(sampleRate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  return out;
}

/** A crude voiced sound: a 150 Hz pulse train with harmonics and a slow loudness change. */
function voiceLike(seconds: number): Float32Array {
  const out = new Float32Array(Math.round(RATE * seconds));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    phase += (2 * Math.PI * (150 + 20 * Math.sin(2 * Math.PI * 2 * t))) / RATE;
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(phase * h) / h;
    out[i] = 0.2 * v * (0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * t));
  }
  return out;
}

const mono = (samples: Float32Array, sampleRate = RATE): PcmAudio => ({ sampleRate, channels: [samples] });

/** All pieces of one channel, joined. */
function joined(pieces: PcmAudio[], channel = 0): Float32Array {
  const total = pieces.reduce((n, p) => n + (p.channels[channel]?.length ?? 0), 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const p of pieces) {
    const ch = p.channels[channel] ?? new Float32Array(0);
    out.set(ch, at);
    at += ch.length;
  }
  return out;
}

/** The strongest period between 2.5 and 12.5 ms (80–400 Hz), by autocorrelation over the middle. */
function fundamental(samples: Float32Array, sampleRate = RATE): number {
  const from = Math.floor(samples.length * 0.2);
  const to = Math.floor(samples.length * 0.8);
  let bestLag = 0;
  let best = -Infinity;
  for (let lag = Math.round(sampleRate / 400); lag <= Math.round(sampleRate / 80); lag++) {
    let sum = 0;
    for (let i = from; i < to - lag; i++) sum += (samples[i] ?? 0) * (samples[i + lag] ?? 0);
    if (sum > best) {
      best = sum;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

/** Frequency from rising zero crossings over the middle of the signal. */
function frequency(samples: Float32Array, sampleRate = RATE): number {
  const from = Math.floor(samples.length * 0.1);
  const to = Math.floor(samples.length * 0.9);
  let first = -1;
  let last = -1;
  let crossings = 0;
  for (let i = from + 1; i < to; i++) {
    if ((samples[i - 1] ?? 0) < 0 && (samples[i] ?? 0) >= 0) {
      if (first < 0) first = i;
      last = i;
      crossings += 1;
    }
  }
  return ((crossings - 1) * sampleRate) / (last - first);
}

function rms(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (samples[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe('needsStretch', () => {
  it('only for a real change of speed', () => {
    expect(needsStretch(0.8)).toBe(true);
    expect(needsStretch(1.25)).toBe(true);
    expect(needsStretch(1)).toBe(false);
    expect(needsStretch(0.995)).toBe(false);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(needsStretch(bad)).toBe(false);
  });
});

describe('stretchSpeech', () => {
  it.each([0.5, 0.8, 1.25, 2])('changes the length by 1/%s and keeps the pitch', (rate) => {
    const out = joined(stretchSpeech(mono(sine(200, 1)), rate));
    expect(out.length).toBe(Math.round(RATE / rate));
    // Resampling would move a 200 Hz tone to 200·rate Hz.
    expect(frequency(out)).toBeCloseTo(200, 0);
  });

  it('keeps the loudness and makes no clicks: a tone comes out as a clean tone', () => {
    const input = sine(220, 1, 0.5);
    const out = joined(stretchSpeech(mono(input), 0.8));
    const middle = [Math.floor(out.length * 0.05), Math.floor(out.length * 0.95)] as const;
    expect(rms(out, ...middle)).toBeCloseTo(rms(input), 2);
    // A click is a jump between neighbouring samples that the tone itself never makes.
    const maxStep = (2 * Math.PI * 220 * 0.5) / RATE;
    let worst = 0;
    for (let i = middle[0]; i < middle[1]; i++) worst = Math.max(worst, Math.abs((out[i] ?? 0) - (out[i - 1] ?? 0)));
    expect(worst).toBeLessThan(maxStep * 1.1);
  });

  it('keeps a voice-like sound at its pitch and loudness', () => {
    const input = voiceLike(1.5);
    const out = joined(stretchSpeech(mono(input), 0.8));
    expect(out.length).toBe(Math.round(input.length / 0.8));
    expect(rms(out)).toBeGreaterThan(rms(input) * 0.85);
    expect(rms(out)).toBeLessThan(rms(input) * 1.15);
    // The voice stays at its pitch; resampling would have moved it down by a fifth of an octave.
    const before = fundamental(input);
    expect(fundamental(out) / before).toBeGreaterThan(0.95);
    expect(fundamental(out) / before).toBeLessThan(1.05);
  });

  it('starts at full loudness: the first samples are the input, not a fade-in', () => {
    const input = sine(200, 0.5);
    const out = joined(stretchSpeech(mono(input), 0.8));
    for (let i = 0; i < 100; i++) expect(out[i]).toBeCloseTo(input[i] ?? 0, 6);
  });

  it('silence stays silence, without NaN', () => {
    const out = joined(stretchSpeech(mono(new Float32Array(RATE)), 0.8));
    expect(out.length).toBe(RATE / 0.8);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('handles audio shorter than one frame', () => {
    const out = joined(stretchSpeech(mono(sine(200, 0.01)), 0.8));
    expect(out.length).toBe(Math.round(240 / 0.8));
    expect(out.every(Number.isFinite)).toBe(true);
  });

  it('stretches every channel the same way', () => {
    const left = voiceLike(0.5);
    const right = left.map((v) => -v);
    const pieces = stretchSpeech({ sampleRate: RATE, channels: [left, right] }, 0.8);
    const l = joined(pieces, 0);
    const r = joined(pieces, 1);
    expect(r.length).toBe(l.length);
    for (let i = 0; i < l.length; i += 97) expect(r[i]).toBeCloseTo(-(l[i] ?? 0), 6);
  });

  it('passes audio through at rate 1, and ignores empty audio', () => {
    const audio = mono(sine(200, 0.1));
    expect(stretchSpeech(audio, 1)).toEqual([audio]);
    expect(stretchSpeech(mono(new Float32Array(0)), 0.8)).toEqual([]);
    expect(stretchSpeech({ sampleRate: RATE, channels: [] }, 0.8)).toEqual([]);
    expect(stretchSpeech({ sampleRate: 0, channels: [new Float32Array(10)] }, 0.8)).toEqual([]);
  });

  it('is fast enough to run on the main thread: a 15-second line in well under half a second', () => {
    // About 35 ms on the dev machine; the bound leaves room for a loaded test run.
    const input = voiceLike(15);
    const started = performance.now();
    stretchSpeech(mono(input), 0.8);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('createStretcher: streaming', () => {
  it('gives exactly the same audio in chunks as all at once, so chunk boundaries leave no seam', () => {
    const input = voiceLike(2);
    const whole = joined(stretchSpeech(mono(input), 0.8));

    const stretcher = createStretcher(0.8);
    const pieces: PcmAudio[] = [];
    const sizes = [1, 37, 900, 4800, 3, 7200, 15_000, 120];
    let at = 0;
    for (let i = 0; at < input.length; i++) {
      const size = sizes[i % sizes.length] ?? 100;
      pieces.push(...stretcher.push(mono(input.slice(at, at + size))));
      at += size;
    }
    pieces.push(...stretcher.end());
    const streamed = joined(pieces);
    expect(streamed.length).toBe(whole.length);
    let worst = 0;
    for (let i = 0; i < whole.length; i++) worst = Math.max(worst, Math.abs((streamed[i] ?? 0) - (whole[i] ?? 0)));
    expect(worst).toBeLessThan(1e-6);
  });

  it('holds back only a few tens of milliseconds, so the voice still starts on the first chunk', () => {
    const stretcher = createStretcher(0.8);
    const first = joined(stretcher.push(mono(voiceLike(0.2))));
    // 200 ms in at 0.8× is 250 ms out; all but about one frame and the seek range comes out now.
    expect(first.length).toBeGreaterThan(Math.round(RATE * 0.2));
  });

  it('starts a new stretch when the format changes, and flushes the old one first', () => {
    const stretcher = createStretcher(0.5);
    const pieces = [
      ...stretcher.push(mono(sine(200, 0.5), 24_000)),
      ...stretcher.push(mono(sine(200, 0.5, 0.5, 16_000), 16_000)),
      ...stretcher.end(),
    ];
    const rates = pieces.map((p) => p.sampleRate);
    expect(rates.slice(0, rates.indexOf(16_000)).every((r) => r === 24_000)).toBe(true);
    expect(rates.slice(rates.indexOf(16_000)).every((r) => r === 16_000)).toBe(true);
    const seconds = pieces.reduce((s, p) => s + (p.channels[0]?.length ?? 0) / p.sampleRate, 0);
    expect(seconds).toBeCloseTo(2, 3);
  });

  it('end() twice, and end() before anything, give nothing', () => {
    const stretcher = createStretcher(0.8);
    expect(stretcher.end()).toEqual([]);
    stretcher.push(mono(sine(200, 0.1)));
    expect(stretcher.end().length).toBe(1);
    expect(stretcher.end()).toEqual([]);
  });
});
