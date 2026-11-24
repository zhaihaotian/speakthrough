import { describe, expect, it } from 'vitest';
import type { AiClient, RunOpts, TaskIO } from '@/contracts';
import { AiMissError } from '@/contracts';
import { runHearEvals, wordErrorRate } from './evals';
import { missingTerms, wavDurationMs } from './hearEvals';

/** A 16-bit mono PCM WAV of `ms` milliseconds at `rate`. */
function wav(ms: number, rate = 16_000): Blob {
  const samples = Math.round((rate * ms) / 1000);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buffer);
  const put = (at: number, text: string): void => { for (let i = 0; i < 4; i += 1) v.setUint8(at + i, text.charCodeAt(i)); };
  put(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); put(8, 'WAVE');
  put(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  put(36, 'data'); v.setUint32(40, samples * 2, true);
  return new Blob([buffer], { type: 'audio/wav' });
}

describe('hearing evals', () => {
  it('word error rate and must-contain terms', () => {
    expect(wordErrorRate('so dp[i] means the fewest coins', 'So dp of i means the fewest coins.')).toBeCloseTo(1 / 8);
    expect(wordErrorRate('like how many coins will it have', 'Like how many coins will it have?')).toBe(0);
    expect(missingTerms('so dp[i] is minus one here', ['dp i|dp of i', 'minus one', 'line eleven'])).toEqual(['line eleven']);
  });

  it('reads the clip length from the WAV header', async () => {
    expect(await wavDurationMs(wav(4000))).toBe(4000);
    expect(await wavDurationMs(wav(1500, 24_000))).toBe(1500);
  });

  it('runs every clip on the device engine, scores it, and counts a miss as WER 1 with no terms found', async () => {
    const calls: { input: TaskIO['hearTurn']['in']; opts: RunOpts | undefined }[] = [];
    const ai = {
      run: (_task: string, input: TaskIO['hearTurn']['in'], opts?: RunOpts) => {
        calls.push({ input, opts });
        if (calls.length === 2) return Promise.reject(new AiMissError('hearTurn', 'device', 'timeout', 'late'));
        return Promise.resolve({ value: { text: 'like how many coins will it have', lang: 'en', original: null }, source: 'on_device', latencyMs: 600, task: 'hearTurn' });
      },
      speakStream: () => { throw new Error('unused'); },
      warmUp: () => Promise.resolve(),
    } as unknown as AiClient;
    const report = await runHearEvals([
      { name: 'a1', audio: wav(3000), script: 'Like how many coins will it have?', mustContain: ['coins'] },
      { name: 'a2', audio: wav(3000), script: 'dp of i is minus one', mustContain: ['dp of i', 'minus one'] },
    ], ai);
    expect(calls.map((c) => [c.input.durationMs, c.input.purpose, c.opts?.engines])).toEqual([[3000, 'turn', ['device']], [3000, 'turn', ['device']]]);
    expect(calls[0]?.input.vocabulary).toContain('dp of i');
    expect(report).toMatchObject({ answered: 1, meanWer: 0, termRecall: 1 / 3 });
    expect(report.clips[1]).toMatchObject({ name: 'a2', wer: 1, missing: ['dp of i', 'minus one'], error: expect.stringMatching(/late/) as unknown });
  });

  it('reports which clips answered within the production hearing deadline, and the held-out half apart (review m7)', async () => {
    const latencies = [600, 3200, 2400, 9000];
    let n = 0;
    const ai = {
      run: () => {
        const latencyMs = latencies[n] ?? 0;
        n += 1;
        return Promise.resolve({ value: { text: 'coins', lang: 'en', original: null }, source: 'on_device', latencyMs, task: 'hearTurn' });
      },
    } as unknown as AiClient;
    const clipOf = (name: string) => ({ name, audio: wav(3000), script: 'coins', mustContain: ['coins'] });
    const report = await runHearEvals(['a', 'b', 'c', 'd'].map(clipOf), ai, undefined, undefined, 2500);
    expect(report).toMatchObject({ answered: 4, withinDeadline: 2, deadlineMs: 2500, heldOut: { clips: 2, withinDeadline: 0, meanWer: 0, termRecall: 1 } });
    expect(report.clips.map((c) => [c.withinDeadline, c.heldOut])).toEqual([[true, false], [false, true], [true, false], [false, true]]);
  });
});
