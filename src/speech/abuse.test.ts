// Things a caller of the speaker should not do, or that only happen on a bad day: re-entrant calls
// from inside listeners, doubled calls, odd rates. Nothing here may hang, leak or speak twice.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpokenInfo } from '@/contracts';
import { pcmChunk } from './testing/audioFixtures';
import { flushMicrotasks } from './testing/fakeClock';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker under abuse', () => {
  it('a listener that speaks the next line the moment the speaker goes idle gets both lines, in order', async () => {
    const h = createSpeakerHarness();
    const results: [string, SpokenInfo][] = [];
    let chained = false;
    h.speaker.on('state', (state) => {
      if (state !== 'idle' || chained) return;
      chained = true;
      void h.speaker.speak('Second.').then((info) => { results.push(['second', info]); });
    });
    void h.speaker.speak('First.').then((info) => { results.push(['first', info]); });
    await h.clock.advanceAsync(5000);
    expect(results).toEqual([
      ['first', { voice: 'cloud', interrupted: false }],
      ['second', { voice: 'cloud', interrupted: false }],
    ]);
    expect(h.speaker.state).toBe('idle');
    expect(h.clock.timerCount).toBe(0);
  });

  it('ten lines fired at once: only the last is heard, every promise settles', async () => {
    const h = createSpeakerHarness();
    const lines = Array.from({ length: 10 }, (_unused, i) => h.say(`Line ${i}.`));
    await h.clock.advanceAsync(5000);
    for (const line of lines.slice(0, 9)) expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    expect(lines[9]?.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.ctx.playing).toHaveLength(0);
    expect(h.speaker.state).toBe('idle');
  });

  it('stop() twice, and stop() after the line ended, change nothing', async () => {
    const h = createSpeakerHarness();
    const line = h.say('Once.');
    await h.clock.advanceAsync(450);
    h.speaker.stop();
    h.speaker.stop();
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: true });
    await h.clock.advanceAsync(5000);
    h.speaker.stop();
    expect(h.states).toEqual(['loading', 'speaking', 'idle']);
  });

  it('a line whose shared request fails after the first audio ends cleanly for both speakers of it', async () => {
    const h = createSpeakerHarness();
    h.voice.fallback = [{ afterMs: 300, chunk: pcmChunk(2000) }, { afterMs: 300, error: voiceDown() }];
    const first = h.say('Flaky.');
    await h.clock.advanceAsync(400);
    const second = h.say('Flaky.');
    await h.clock.advanceAsync(5000);
    expect(first.result()).toEqual({ voice: 'cloud', interrupted: true });
    expect(second.result()).toEqual({ voice: 'cloud', interrupted: false, failed: true });
    expect(h.voice.calls).toEqual(['Flaky.']);
    expect(h.clock.timerCount).toBe(0);
  });

  it('a rate that is not a number, zero or negative still plays, at normal or half speed', async () => {
    const h = createSpeakerHarness();
    const seconds = (from: number): number =>
      h.ctx.sources.slice(from).reduce((sum, s) => sum + (s.buffer?.duration ?? 0), 0);
    const cases: [number, number][] = [[Number.NaN, 0.5], [0, 1], [-3, 1]];
    for (const [rate, expected] of cases) {
      const from = h.ctx.sources.length;
      const line = h.say(`Rate ${rate}.`, { rate });
      await h.clock.advanceAsync(3000);
      expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
      expect(seconds(from)).toBeCloseTo(expected, 3);
      expect(h.ctx.sources.slice(from).every((s) => s.playbackRate.value === 1)).toBe(true);
    }
  });

  it('unlock() before, during and after a line changes nothing about it', async () => {
    const h = createSpeakerHarness();
    h.speaker.unlock();
    const line = h.say('Unlocked.');
    h.speaker.unlock();
    await h.clock.advanceAsync(450);
    h.speaker.unlock();
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.contextsCreated).toBe(1);
  });
});
