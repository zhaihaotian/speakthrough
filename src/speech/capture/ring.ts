// The last ~90 s of the candidate's microphone as 16 kHz mono 16-bit PCM, addressed by
// performance.now() times so the session can ask for "the audio of this turn".
//
// Time model: samples are contiguous, so sample i was captured at t0 + i / 16 ms. The audio clock
// and performance.now() drift apart a little, and a suspended context leaves a hole; write() is told
// when each chunk really ended and fills a hole with silence (or nudges t0 back) when the two
// disagree by more than DRIFT_MS, so the mapping never drifts far.

export const RATE = 16_000;
const PER_MS = RATE / 1000;
export const RING_SECONDS = 90;
export const MAX_CLIP_MS = 30_000;
/** Disagreement between the sample count and the clock that counts as a hole (or a jump back). */
const DRIFT_MS = 100;

export interface ClipRange {
  /** Absolute sample index of the first sample (inclusive). */
  start: number;
  /** Absolute sample index after the last sample. */
  end: number;
}

export class PcmRing {
  private readonly data: Int16Array;
  /** Samples ever written (absolute index of the next sample). */
  private written = 0;
  /** performance.now() of absolute sample 0; null before the first chunk. */
  private t0: number | null = null;

  constructor(readonly capacity = RING_SECONDS * RATE) {
    this.data = new Int16Array(capacity);
  }

  get total(): number { return this.written; }

  /** Oldest absolute sample index still held. */
  get oldest(): number { return Math.max(0, this.written - this.capacity); }

  /** performance.now() just after the last sample written; null before any audio. */
  get latestAt(): number | null {
    return this.t0 === null ? null : this.t0 + this.written / PER_MS;
  }

  /** performance.now() of an absolute sample index. */
  timeOf(index: number): number {
    return (this.t0 ?? 0) + index / PER_MS;
  }

  /**
   * Appends samples (-1..1 floats) whose last one was captured at `endAt` (performance.now()).
   * Returns the absolute index of the first sample written (after any filled hole).
   */
  write(samples: Float32Array, endAt: number): number {
    const n = samples.length;
    if (this.t0 === null) {
      this.t0 = endAt - n / PER_MS;
    } else {
      const expectedEnd = this.t0 + (this.written + n) / PER_MS;
      const gap = endAt - expectedEnd;
      if (gap > DRIFT_MS) this.fillSilence(Math.round(gap * PER_MS));
      else if (gap < -DRIFT_MS) this.t0 += gap;
    }
    const first = this.written;
    for (let i = 0; i < n; i++) {
      const s = samples[i] ?? 0;
      const clamped = s > 1 ? 1 : s < -1 ? -1 : s;
      this.data[(this.written + i) % this.capacity] = Math.round(clamped * 32767);
    }
    this.written += n;
    return first;
  }

  private fillSilence(count: number): void {
    // A hole longer than the buffer leaves nothing older worth keeping.
    const n = Math.min(count, this.capacity);
    for (let i = 0; i < n; i++) this.data[(this.written + i) % this.capacity] = 0;
    this.written += count;
  }

  /**
   * The sample range for [from, to) in performance.now() ms: cut to the first MAX_CLIP_MS, the end
   * clamped to what has been written, a start before the first sample clamped to it while nothing
   * has rolled out yet. null when the start has left the buffer or nothing lies inside.
   */
  range(from: number, to: number, maxMs = MAX_CLIP_MS): ClipRange | null {
    if (this.t0 === null || !(to > from)) return null;
    let start = Math.floor((from - this.t0) * PER_MS);
    let end = Math.ceil((to - this.t0) * PER_MS);
    if (start < 0) {
      if (this.oldest > 0) return null;
      start = 0;
    }
    if (start < this.oldest) return null;
    end = Math.min(end, this.written, start + Math.round(maxMs * PER_MS));
    if (end <= start) return null;
    return { start, end };
  }

  /** Copies an absolute range out of the buffer. The caller got the range from range(). */
  read({ start, end }: ClipRange): Int16Array {
    const out = new Int16Array(end - start);
    for (let i = start; i < end; i++) out[i - start] = this.data[i % this.capacity] ?? 0;
    return out;
  }
}
