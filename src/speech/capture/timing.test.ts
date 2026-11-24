import { describe, expect, it } from 'vitest';
import { chunkEndTime } from './capture';
import type { CaptureContextLike } from './capture';

function ctx(ts: { contextTime: number; performanceTime: number } | null, outputLatency?: number): CaptureContextLike {
  return {
    state: 'running',
    sampleRate: 48_000,
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
    audioWorklet: { addModule: () => Promise.resolve() },
    createMediaStreamSource: () => { throw new Error('unused'); },
    createGain: () => { throw new Error('unused'); },
    destination: null,
    ...(ts ? { getOutputTimestamp: () => ts } : {}),
    ...(outputLatency === undefined ? {} : { outputLatency }),
  } as CaptureContextLike;
}

describe('chunk capture times (one clock source)', () => {
  it('maps the audio clock to performance.now() and takes the output latency off', () => {
    // Render clock at 10 s ↔ 5000 ms; the chunk ended at frame 10 s; 40 ms of output latency.
    const c = ctx({ contextTime: 10, performanceTime: 5000 }, 0.04);
    expect(chunkEndTime(c, 480_000, 5100)).toBeCloseTo(4960, 6);
  });

  it('a Bluetooth output latency (200 ms) still uses the audio clock, not the arrival time', () => {
    // The render clock runs 150 ms ahead of the frame: without the latency the stamp lies in the future.
    const c = ctx({ contextTime: 10, performanceTime: 5000 }, 0.2);
    const at = chunkEndTime(c, 480_000 + 7_200, 5000); // frame 10.15 s
    expect(at).toBeCloseTo(4950, 6);
  });

  it('never lies after the arrival time, and falls back to it without a timestamp', () => {
    expect(chunkEndTime(ctx({ contextTime: 10, performanceTime: 5000 }, 0), 480_000 + 4_800, 5050)).toBe(5050);
    expect(chunkEndTime(ctx(null), 480_000, 5050)).toBe(5050);
    expect(chunkEndTime(ctx({ contextTime: 0, performanceTime: 0 }), 480_000, 5050)).toBe(5050);
  });
});
