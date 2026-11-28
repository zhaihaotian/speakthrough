import { describe, expect, it } from 'vitest';
import { wavBlob, withTrailingSilence } from './wav';

async function samplesOf(blob: Blob): Promise<{ rate: number; samples: Int16Array }> {
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  return { rate: view.getUint32(24, true), samples: new Int16Array(bytes.slice(44, 44 + view.getUint32(40, true))) };
}

describe('withTrailingSilence', () => {
  it('keeps the clip and adds the asked silence after it, with a correct header', async () => {
    const clip = wavBlob(Int16Array.from([1000, -2000, 3000]), 16000);
    const padded = await withTrailingSilence(clip, 600);
    const { rate, samples } = await samplesOf(padded);
    expect(rate).toBe(16000);
    expect(samples.length).toBe(3 + 9600);
    expect(Array.from(samples.slice(0, 3))).toEqual([1000, -2000, 3000]);
    expect(samples.slice(3).every((s) => s === 0)).toBe(true);
    expect(padded.size).toBe(44 + samples.length * 2);
    expect(new DataView(await padded.arrayBuffer()).getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(padded.type).toBe('audio/wav');
  });

  it('returns anything that is not a PCM16 WAV unchanged', async () => {
    const other = new Blob([new Uint8Array(100)], { type: 'audio/webm' });
    expect(await withTrailingSilence(other, 600)).toBe(other);
    const clip = wavBlob(Int16Array.from([1]), 16000);
    expect(await withTrailingSilence(clip, 0)).toBe(clip);
  });
});
