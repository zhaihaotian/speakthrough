import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pcmChunk } from './testing/audioFixtures';
import { VOICES } from './testing/fakeAudio';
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

  it('plays a cached line with the cloud voice even when offline: it needs no network', async () => {
    h.say('Go ahead.');
    await h.clock.advanceAsync(1000);
    h.online = false;

    const replay = h.say('Go ahead.');
    await flushMicrotasks();
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(530);
    expect(replay.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.voice.calls).toHaveLength(1);
    expect(h.synth.spoken).toHaveLength(0);

    // A line that is not in the cache still goes to the browser voice, without a cloud request.
    const other = h.say('Something new.');
    await h.clock.advanceAsync(2000);
    expect(other.result()).toEqual({ voice: 'browser', interrupted: false });
    expect(h.voice.calls).toHaveLength(1);
  });

  it('offline, a line that is only half fetched goes to the browser voice at once', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { hang: true }];
    h.say('Half fetched.');
    await h.clock.advanceAsync(450);
    h.online = false;
    h.say('Half fetched.');
    await h.clock.advanceAsync(100);
    expect(h.synth.texts).toEqual(['Half fetched.']);
  });

  it('localOnly and the browser-voice setting still mean the browser voice for a cached line', async () => {
    h.say('Go ahead.');
    await h.clock.advanceAsync(1000);

    const local = h.say('Go ahead.', { localOnly: true });
    await h.clock.advanceAsync(1000);
    expect(local.result()).toEqual({ voice: 'browser', interrupted: false });

    h.speaker.setVoice('browser');
    const browser = h.say('Go ahead.');
    await h.clock.advanceAsync(1000);
    expect(browser.result()).toEqual({ voice: 'browser', interrupted: false });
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

describe('speaker: stop, interruption and mute', () => {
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

  it('stop() while loading reports that nothing was spoken, and no fallback fires later', async () => {
    const line = h.say('Never heard.');
    await h.clock.advanceAsync(100);
    h.speaker.stop();
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    await h.clock.advanceAsync(5000);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(0);
  });

  it('stop() silences the browser voice immediately', async () => {
    h.online = false;
    const line = h.say('One sentence. Two sentences. Three sentences.');
    await h.clock.advanceAsync(100);
    h.speaker.stop();
    expect(h.synth.cancelCalls).toBe(1);
    await h.clock.advanceAsync(5000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: true });
    expect(h.synth.texts).toEqual(['One sentence.']);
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

    h.online = false;
    const spoken = h.say('And the browser voice.');
    await h.clock.advanceAsync(5000);
    expect(spoken.result()).toEqual({ voice: 'browser', interrupted: true });
    expect(h.synth.speaking).toBe(false);
  });

  it('a listener that stops the speaker while it is still loading leaves nothing behind', async () => {
    h.speaker.on('state', (state) => { if (state === 'loading') h.speaker.stop(); });
    const line = h.say('Stopped at once.');
    await h.clock.advanceAsync(5000);
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    expect(h.voice.calls).toHaveLength(0);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.clock.timerCount).toBe(0);
  });

  it('stop() with nothing playing is harmless', () => {
    h.speaker.stop();
    expect(h.speaker.state).toBe('idle');
    expect(h.states).toEqual([]);
  });

  it('muted: nothing plays and speak() resolves at once with voice none', async () => {
    h.speaker.setMuted(true);
    expect(await h.speaker.speak('Silence.')).toEqual({ voice: 'none', interrupted: false });
    expect(h.voice.calls).toHaveLength(0);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.contextsCreated).toBe(0);
    expect(h.speaker.state).toBe('idle');

    h.speaker.setMuted(false);
    h.say('Sound again.');
    await h.clock.advanceAsync(400);
    expect(h.ctx.sources).toHaveLength(1);
  });

  it('muting stops the line that is playing', async () => {
    const line = h.say('Muted midway.');
    await h.clock.advanceAsync(450);
    h.speaker.setMuted(true);
    await flushMicrotasks();
    expect(h.ctx.playing).toHaveLength(0);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: true });
  });

  it('empty text resolves at once with voice none', async () => {
    expect(await h.speaker.speak('   ')).toEqual({ voice: 'none', interrupted: false });
    expect(h.voice.calls).toHaveLength(0);
  });
});

describe('speaker: browser voice', () => {
  it("setVoice('browser') skips the cloud", async () => {
    h.speaker.setVoice('browser');
    const line = h.say('Instant voice.');
    expect(h.voice.calls).toHaveLength(0);
    expect(h.synth.texts).toEqual(['Instant voice.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });

    h.speaker.setVoice('cloud');
    h.say('Cloud again.');
    expect(h.voice.calls).toEqual(['Cloud again.']);
  });

  it('localOnly skips the cloud for one line', () => {
    h.say('Local only.', { localOnly: true });
    expect(h.voice.calls).toHaveLength(0);
    expect(h.synth.texts).toEqual(['Local only.']);
  });

  it('speaks one sentence per utterance, in order, with an en-US voice on this device', async () => {
    h.speaker.setVoice('browser');
    const line = h.say('It works. Can you do better? Think about space.', { rate: 0.8 });
    await h.clock.advanceAsync(10_000);
    expect(h.synth.texts).toEqual(['It works.', 'Can you do better?', 'Think about space.']);
    for (const spec of h.synth.spoken) {
      expect(spec.voice).toBe(VOICES.usLocal);
      expect(spec.lang).toBe('en-US');
      expect(spec.rate).toBe(0.8);
    }
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });

  it('keeps a line break as a sentence end', async () => {
    h.speaker.setVoice('browser');
    h.say('Good\n\n  Now the follow-up');
    await h.clock.advanceAsync(10_000);
    expect(h.synth.texts).toEqual(['Good', 'Now the follow-up']);
  });

  it('never has two sentences queued at once', async () => {
    h.speaker.setVoice('browser');
    h.say('First sentence. Second sentence.');
    await h.clock.advanceAsync(100);
    expect(h.synth.texts).toEqual(['First sentence.']);
    await h.clock.advanceAsync(15 * 50);
    expect(h.synth.texts).toEqual(['First sentence.', 'Second sentence.']);
  });

  it('moves on when an utterance never reports its end', async () => {
    h.speaker.setVoice('browser');
    h.synth.behaviour = 'silent';
    const line = h.say('Stuck. Also stuck.');
    await h.clock.advanceAsync(4000 + 6 * 130 + 80);
    expect(h.synth.texts).toEqual(['Stuck.', 'Also stuck.']);
    await h.clock.advanceAsync(4000 + 11 * 130);
    expect(line.result()).toEqual({ voice: 'none', interrupted: false });
    expect(h.speaker.state).toBe('idle');
  });
});
