// The Hybrid meter counts the cloud voice apart from cloud inference, and only from what the
// speaker really played: one 'speak' record per line heard, nothing for a line that failed,
// nothing for prefetched lines that were never spoken.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Meter } from '@/contracts';
import { flushMicrotasks } from './testing/fakeClock';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

let h: SpeakerHarness;

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker: voice telemetry', () => {
  it('records one speak call per cloud line, with the time to first audio and the session time it was heard', async () => {
    h.sessionT = 61;
    const line = h.say('Tell me about your approach.');
    await h.clock.advanceAsync(399);
    expect(h.meter.records).toEqual([]);
    h.sessionT = 61.4;
    await h.clock.advanceAsync(1);
    expect(h.meter.records).toEqual([{ t: 61.4, task: 'speak', source: 'cloud', latencyMs: 400, ok: true }]);

    await h.clock.advanceAsync(2000);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    // The second chunk and the end of the line add nothing.
    expect(h.meter.records).toHaveLength(1);
  });

  it('a replay from the cache counts again, with a time to first audio of about zero', async () => {
    h.say('Go ahead and code it.');
    await h.clock.advanceAsync(1000);
    h.say('Go ahead and code it.');
    await flushMicrotasks();
    expect(h.meter.records.map((r) => r.latencyMs)).toEqual([400, 0]);
    expect(h.voice.calls).toHaveLength(1);
  });

  it.each<[string, () => void]>([
    ['the cloud voice fails before any audio', () => { h.voice.fallback = [{ afterMs: 100, error: voiceDown() }]; }],
    ['the cloud voice cannot even be asked', () => { h.voice.throwOnCall = voiceDown(); }],
    ['audio stays locked (no gesture yet)', () => { h.ctx.state = 'suspended'; h.ctx.resumeBehaviour = 'hang'; }],
    ['no chunk can be scheduled', () => { h.ctx.createBufferSource = () => { throw new Error('InvalidStateError'); }; }],
  ])('records nothing for a line that failed: %s', async (_name, arrange) => {
    arrange();
    const line = h.say('A line.');
    await h.clock.advanceAsync(10_000);
    expect(line.result()).toEqual({ voice: 'none', interrupted: false, failed: true });
    expect(h.meter.records).toEqual([]);
  });

  it('prefetching records nothing; the first play of a prefetched line counts once, at about zero', async () => {
    h.speaker.prefetch(['Hi, I am your interviewer.', 'Go ahead and code it.', 'Sounds good.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toHaveLength(3);
    expect(h.meter.records).toEqual([]);

    h.say('Hi, I am your interviewer.');
    await flushMicrotasks();
    expect(h.meter.records).toEqual([expect.objectContaining({ task: 'speak', source: 'cloud', latencyMs: 0 })]);
  });

  it('a line spoken while its prefetch runs counts from the moment it was asked for', async () => {
    h.speaker.prefetch(['Shared.']);
    await h.clock.advanceAsync(300);
    h.say('Shared.');
    await h.clock.advanceAsync(100);
    expect(h.meter.records.map((r) => r.latencyMs)).toEqual([100]);
  });

  it('counts the wait for a slow audio device: the time to first audio is what the candidate hears', async () => {
    h.speaker.prefetch(['Welcome.']);
    await h.clock.advanceAsync(600);
    h.ctx.state = 'suspended';
    h.ctx.resumeDelayMs = 600;
    h.say('Welcome.');
    await h.clock.advanceAsync(600);
    expect(h.meter.records.map((r) => r.latencyMs)).toEqual([600]);
  });

  it('a line cut off before its first audio records nothing; one cut off after it counts', async () => {
    h.say('Cut before.');
    await h.clock.advanceAsync(300);
    h.speaker.stop();
    await h.clock.advanceAsync(3000);
    expect(h.meter.records).toEqual([]);

    h.say('Cut after.');
    await h.clock.advanceAsync(450);
    h.speaker.stop();
    await h.clock.advanceAsync(3000);
    expect(h.meter.records).toHaveLength(1);
  });

  it('ten lines fired at once count as the one that was heard', async () => {
    for (let i = 0; i < 10; i++) h.say(`Line ${i}.`);
    await h.clock.advanceAsync(5000);
    expect(h.meter.records).toHaveLength(1);
  });

  it('a broken meter or session clock never costs the line its voice', async () => {
    const broken: Meter = { ...h.meter, record: () => { throw new Error('meter is gone'); } };
    const speaker = h.another({ audioContext: () => h.ctx }, { meter: broken });
    const spoken = speaker.speak('Still spoken.');
    await h.clock.advanceAsync(2000);
    expect(await spoken).toEqual({ voice: 'cloud', interrupted: false });

    for (const clock of [() => { throw new Error('no session'); }, () => Number.NaN]) {
      const other = h.another({ audioContext: () => h.ctx }, { sessionClock: clock });
      h.meter.records = [];
      void other.speak('Clockless.');
      await h.clock.advanceAsync(2000);
      expect(h.meter.records).toEqual([expect.objectContaining({ t: 0, task: 'speak' })]);
    }
  });

  it('works without a meter at all', async () => {
    const speaker = h.another({ audioContext: () => h.ctx }, { meter: undefined, sessionClock: undefined });
    const spoken = speaker.speak('No meter.');
    await h.clock.advanceAsync(2000);
    expect(await spoken).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.meter.records).toEqual([]);
  });

  it.each([
    ['streamed', async () => {}],
    ['cached', async () => { h.speaker.prefetch(['Interrupted.']); await h.clock.advanceAsync(1000); }],
  ])('a meter subscriber that stops the speaker while the first audio is recorded leaves no sound (%s)', async (_name, arrange) => {
    await arrange();
    h.meter.onRecord = () => { h.speaker.stop(); };
    const line = h.say('Interrupted.');
    await h.clock.advanceAsync(400);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: true });
    expect(h.ctx.playing).toHaveLength(0);
    expect(h.speaker.state).toBe('idle');
    await h.clock.advanceAsync(5000);
    expect(h.ctx.playing).toHaveLength(0);
    expect(h.meter.records).toHaveLength(1);
    expect(h.clock.timerCount).toBe(0);
  });

  it('a meter subscriber that speaks the next line from inside the record gets that line played and counted', async () => {
    let chained = false;
    h.meter.onRecord = () => {
      if (chained) return;
      chained = true;
      void h.speaker.speak('Next.');
    };
    const first = h.say('First.');
    await h.clock.advanceAsync(5000);
    expect(first.result()).toEqual({ voice: 'cloud', interrupted: true });
    expect(h.meter.records).toHaveLength(2);
    expect(h.speaker.state).toBe('idle');
    expect(h.ctx.playing).toHaveLength(0);
  });
});
