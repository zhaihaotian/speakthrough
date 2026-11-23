// Slower (or faster) speech at the same pitch, for the "Slower" replay of the cloud voice.
//
// An AudioBufferSourceNode's playbackRate resamples: at 0.8× the interviewer would also sound
// about four semitones lower, like a tape running down. WSOLA (waveform-similarity overlap-add)
// keeps the pitch: it cuts the audio into short overlapping frames, lays them out at a different
// spacing, and moves each frame by a few milliseconds so that its waveform continues the previous
// frame smoothly.
//
// It streams: chunks go in as the cloud voice sends them, and the output is the same as if the
// whole line had been stretched at once, so there is no seam at chunk boundaries.

import { pcmFrames } from './pcm';
import type { PcmAudio } from './pcm';

/** Frame length: a few pitch periods of a low voice. */
const FRAME_SEC = 0.03;
/** How far a frame may move from its nominal place: one pitch period of a 125 Hz voice. */
const SEEK_SEC = 0.008;
/** Every second sample is enough to line up the waveforms of speech. */
const STRIDE = 2;
/**
 * The seek range is first scanned at every fourth offset, comparing every fourth sample, and then
 * refined around the best one: about a sixth of the work of a full scan (a 15-second line at 0.8×
 * would otherwise take about 200 ms of main thread).
 */
const COARSE = 4;
/** Rates this close to 1 are played as they are. */
const SAME_RATE = 0.01;
const MIN_HALF_FRAME = 8;

export interface Stretcher {
  /** The next chunk. Returns the audio that is final so far (often a little less than went in). */
  push(audio: PcmAudio): PcmAudio[];
  /** The stream is over: the rest of the audio. */
  end(): PcmAudio[];
}

/** True when `rate` changes the speed enough to be worth stretching. */
export function needsStretch(rate: number): boolean {
  return Number.isFinite(rate) && rate > 0 && Math.abs(rate - 1) >= SAME_RATE;
}

/** Grows a buffer to hold at least `need` samples, keeping its contents. */
function ensure(buffer: Float32Array, need: number): Float32Array {
  if (buffer.length >= need) return buffer;
  const grown = new Float32Array(Math.max(need, buffer.length * 2, 4096));
  grown.set(buffer);
  return grown;
}

/** One stretch of audio in one format (sample rate and channel count). */
interface Track {
  sampleRate: number;
  half: number;
  frameLen: number;
  seek: number;
  /** Periodic Hann: two of them half a frame apart add up to exactly 1. */
  window: Float32Array;
  input: Float32Array[];
  inLen: number;
  out: Float32Array[];
  /** The next frame to place. Output before k·half is final. */
  k: number;
  /** Input position of the previous frame. */
  prev: number;
  emitted: number;
}

function newTrack(sampleRate: number, channels: number): Track {
  const half = Math.max(MIN_HALF_FRAME, Math.round((sampleRate * FRAME_SEC) / 2));
  const frameLen = half * 2;
  const window = new Float32Array(frameLen);
  for (let j = 0; j < frameLen; j++) window[j] = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / frameLen);
  return {
    sampleRate, half, frameLen, window,
    seek: Math.max(1, Math.round(sampleRate * SEEK_SEC)),
    input: Array.from({ length: channels }, () => new Float32Array(0)),
    inLen: 0,
    out: Array.from({ length: channels }, () => new Float32Array(0)),
    k: 0,
    prev: 0,
    emitted: 0,
  };
}

export function createStretcher(rate: number): Stretcher {
  let track: Track | null = null;

  /** How well the waveform at `cand` continues the one at `target`: normalised cross-correlation. */
  function similarity(t: Track, target: number, cand: number, stride: number): number {
    const guide = t.input[0];
    if (!guide) return 0;
    let dot = 0;
    let energy = 0;
    for (let j = 0; j < t.half; j += stride) {
      const a = target + j;
      const b = cand + j;
      if (a >= t.inLen || b >= t.inLen) break;
      const value = guide[b] ?? 0;
      dot += (guide[a] ?? 0) * value;
      energy += value * value;
    }
    return energy > 1e-12 ? dot / Math.sqrt(energy) : 0;
  }

  /** Where frame k starts in the input: near its nominal place, where it best continues the previous frame. */
  function frameStart(t: Track, k: number): number {
    if (k === 0) return 0;
    const nominal = Math.round(k * t.half * rate);
    // What would naturally follow the previous frame's first half.
    const target = t.prev + t.half;
    const lo = Math.max(0, nominal - t.seek);
    const hi = nominal + t.seek;
    let coarse = nominal;
    let coarseScore = similarity(t, target, nominal, COARSE);
    for (let cand = lo; cand <= hi; cand += COARSE) {
      const score = similarity(t, target, cand, COARSE);
      if (score > coarseScore) {
        coarseScore = score;
        coarse = cand;
      }
    }
    let best = coarse;
    let bestScore = similarity(t, target, coarse, STRIDE);
    for (let cand = Math.max(lo, coarse - COARSE + 1); cand <= Math.min(hi, coarse + COARSE - 1); cand++) {
      if (cand === coarse) continue;
      const score = similarity(t, target, cand, STRIDE);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    return best;
  }

  /** True when frame k can be placed with the input received so far (always true once the stream is over). */
  function ready(t: Track, k: number, ended: boolean): boolean {
    if (ended) return k * t.half < Math.round(t.inLen / rate);
    if (k === 0) return t.inLen >= t.frameLen;
    return Math.round(k * t.half * rate) + t.seek + t.frameLen <= t.inLen;
  }

  function place(t: Track): void {
    const at = t.k * t.half;
    const start = frameStart(t, t.k);
    for (let c = 0; c < t.out.length; c++) {
      const out = ensure(t.out[c] ?? new Float32Array(0), at + t.frameLen);
      t.out[c] = out;
      const src = t.input[c];
      if (!src) continue;
      for (let j = 0; j < t.frameLen; j++) {
        const i = start + j;
        // Past the end of the line: silence.
        if (i >= t.inLen) break;
        // The very first half frame has nothing before it to cross-fade with.
        const w = t.k === 0 && j < t.half ? 1 : (t.window[j] ?? 0);
        out[at + j] = (out[at + j] ?? 0) + (src[i] ?? 0) * w;
      }
    }
    t.prev = start;
    t.k += 1;
  }

  function emit(t: Track, upTo: number): PcmAudio[] {
    if (upTo <= t.emitted) return [];
    const from = t.emitted;
    t.emitted = upTo;
    return [{
      sampleRate: t.sampleRate,
      channels: t.out.map((out) => {
        const piece = new Float32Array(upTo - from);
        piece.set(out.subarray(from, Math.min(upTo, out.length)));
        return piece;
      }),
    }];
  }

  function run(t: Track, ended: boolean): PcmAudio[] {
    while (ready(t, t.k, ended)) place(t);
    return emit(t, ended ? Math.round(t.inLen / rate) : t.k * t.half);
  }

  return {
    push(audio) {
      const frames = pcmFrames(audio);
      if (frames === 0 || audio.channels.length === 0 || !(audio.sampleRate > 0)) return [];
      if (!needsStretch(rate)) return [audio];
      const out: PcmAudio[] = [];
      if (track && (track.sampleRate !== audio.sampleRate || track.input.length !== audio.channels.length)) {
        // A new format starts a new stretch; whatever the old one still held comes out first.
        out.push(...run(track, true));
        track = null;
      }
      const t = track ?? newTrack(audio.sampleRate, audio.channels.length);
      track = t;
      for (let c = 0; c < t.input.length; c++) {
        const buffer = ensure(t.input[c] ?? new Float32Array(0), t.inLen + frames);
        buffer.set((audio.channels[c] ?? new Float32Array(frames)).subarray(0, frames), t.inLen);
        t.input[c] = buffer;
      }
      t.inLen += frames;
      out.push(...run(t, false));
      return out;
    },

    end() {
      const t = track;
      track = null;
      return t ? run(t, true) : [];
    },
  };
}

/** The whole line at once. */
export function stretchSpeech(audio: PcmAudio, rate: number): PcmAudio[] {
  const stretcher = createStretcher(rate);
  return [...stretcher.push(audio), ...stretcher.end()];
}
