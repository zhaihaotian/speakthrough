import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pcmChunk } from './testing/audioFixtures';
import { flushMicrotasks } from './testing/fakeClock';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

let h: SpeakerHarness;

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker: cache', () => {
  it('plays a repeated line from the cache: no second cloud call, audio at once', async () => {
    h.say('Go ahead.');
    await h.clock.advanceAsync(1000);
    expect(h.voice.calls).toHaveLength(1);
    const before = h.ctx.sources.length;

    const again = h.say('Go ahead.');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(1);
    expect(h.ctx.sources.length).toBe(before + 2);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(530);
    expect(again.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('treats text that differs only in whitespace as the same line', async () => {
    h.say('Go  ahead.');
    await h.clock.advanceAsync(1000);
    h.say(' Go ahead. ');
    await flushMicrotasks();
    expect(h.voice.calls).toEqual(['Go ahead.']);
  });

  it('keeps about 50 lines and drops the least recently used', async () => {
    h.voice.fallback = [{ afterMs: 10, chunk: pcmChunk(10) }];
    for (let i = 0; i < 51; i++) {
      h.say(`Line ${i}.`);
      await h.clock.advanceAsync(60);
      // Line 0 is replayed along the way, so line 1 is the least recently used.
      if (i === 49) {
        h.say('Line 0.');
        await h.clock.advanceAsync(60);
      }
    }
    expect(h.voice.calls).toHaveLength(51);
    h.say('Line 0.');
    await h.clock.advanceAsync(60);
    expect(h.voice.calls).toHaveLength(51);
    h.say('Line 1.');
    await h.clock.advanceAsync(60);
    expect(h.voice.calls).toHaveLength(52);
  });

  it('shares one cloud request between two requests for the same line', async () => {
    const first = h.say('Same line.');
    await h.clock.advanceAsync(100);
    const second = h.say('Same line.');
    await h.clock.advanceAsync(900);
    expect(h.voice.calls).toHaveLength(1);
    expect(first.result()).toEqual({ voice: 'none', interrupted: true });
    expect(second.result()).toEqual({ voice: 'cloud', interrupted: false });
  });
});

describe('speaker: stop and interruption', () => {
  it('speak() cancels whatever is playing', async () => {
    const first = h.say('The first line.');
    await h.clock.advanceAsync(450);
    expect(h.ctx.playing).toHaveLength(1);

    const second = h.say('The second line.');
    await flushMicrotasks();
    expect(first.result()).toEqual({ voice: 'cloud', interrupted: true });
    expect(h.ctx.playing).toHaveLength(0);
    expect(h.ctx.sources[0]?.stopped).toBe(true);
    expect(h.speaker.state).toBe('loading');

    await h.clock.advanceAsync(1000);
    expect(second.result()).toEqual({ voice: 'cloud', interrupted: false });
    // No idle blip between the two lines.
    expect(h.states).toEqual(['loading', 'speaking', 'loading', 'speaking', 'idle']);
  });

  it('stop() silences the cloud voice immediately', async () => {
    const line = h.say('Cut me off.');
    await h.clock.advanceAsync(520);
    h.speaker.stop();
    expect(h.ctx.playing).toHaveLength(0);
    expect(h.speaker.state).toBe('idle');
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: true });

    // Chunks that arrive after the stop are not played.
    const count = h.ctx.sources.length;
    await h.clock.advanceAsync(2000);
    expect(h.ctx.sources).toHaveLength(count);
    expect(h.speaker.state).toBe('idle');
  });

  it('stop() while loading reports that nothing was spoken, and nothing plays later', async () => {
    const line = h.say('Never heard.');
    await h.clock.advanceAsync(100);
    h.speaker.stop();
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    await h.clock.advanceAsync(5000);
    expect(h.ctx.sources).toHaveLength(0);
  });

  it('a listener that stops the speaker the moment it starts speaking leaves nothing playing', async () => {
    h.say('Go ahead.');
    await h.clock.advanceAsync(1000);
    // Cached now: both chunks are scheduled in one go, and the listener fires in the middle of it.
    h.speaker.on('state', (state) => { if (state === 'speaking') h.speaker.stop(); });
    const line = h.say('Go ahead.');
    await flushMicrotasks();
    expect(h.ctx.playing).toHaveLength(0);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: true });
    expect(h.speaker.state).toBe('idle');
  });

  it('a listener that stops the speaker while it is still loading leaves nothing behind', async () => {
    h.speaker.on('state', (state) => { if (state === 'loading') h.speaker.stop(); });
    const line = h.say('Stopped at once.');
    await h.clock.advanceAsync(5000);
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    expect(h.voice.calls).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.clock.timerCount).toBe(0);
  });

  it('stop() with nothing playing is harmless', () => {
    h.speaker.stop();
    expect(h.speaker.state).toBe('idle');
    expect(h.states).toEqual([]);
  });

  it('empty text resolves at once with voice none', async () => {
    expect(await h.speaker.speak('   ')).toEqual({ voice: 'none', interrupted: false });
    expect(h.voice.calls).toHaveLength(0);
  });
});
