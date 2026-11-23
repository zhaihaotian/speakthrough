import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError } from '@/contracts';
import { pcmChunk } from './testing/audioFixtures';
import { flushMicrotasks } from './testing/fakeClock';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';
import type { SpeakerHarness } from './testing/speakerHarness';

let h: SpeakerHarness;

beforeEach(() => {
  h = createSpeakerHarness();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('speaker: prefetch', () => {
  it('fetches the lines in the background, two at a time, in the order given', async () => {
    h.speaker.prefetch(['One.', 'Two.', 'Three.', 'Four.', 'Five.']);
    expect(h.voice.calls).toEqual(['One.', 'Two.']);
    expect(h.speaker.state).toBe('idle');

    await h.clock.advanceAsync(499);
    expect(h.voice.calls).toEqual(['One.', 'Two.']);
    await h.clock.advanceAsync(1);
    expect(h.voice.calls).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
    await h.clock.advanceAsync(500);
    expect(h.voice.calls).toEqual(['One.', 'Two.', 'Three.', 'Four.', 'Five.']);

    // Nothing was played and nothing was announced: this is background work.
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.states).toEqual([]);
    expect(h.contextsCreated).toBe(0);
  });

  it('makes the first play of a prefetched line start at once, with no second cloud request', async () => {
    h.speaker.prefetch(["Let's get started."]);
    await h.clock.advanceAsync(500);

    const line = h.say("Let's get started.");
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(1);
    expect(h.speaker.state).toBe('speaking');
    expect(h.ctx.sources).toHaveLength(2);
    await h.clock.advanceAsync(530);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('keys the cache like speak() does: whitespace does not make a new line', async () => {
    h.speaker.prefetch(['  Go   ahead. ', 'Go ahead.', '', '   ']);
    expect(h.voice.calls).toEqual(['Go ahead.']);
    await h.clock.advanceAsync(500);
    h.say('Go ahead.');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(1);
  });

  it('skips lines that are already cached, being fetched or queued', async () => {
    h.say('Spoken before.');
    await h.clock.advanceAsync(1000);
    h.say('Loading now.');
    await h.clock.advanceAsync(100);
    expect(h.voice.calls).toEqual(['Spoken before.', 'Loading now.']);

    h.speaker.prefetch(['Spoken before.', 'Loading now.', 'New.', 'New.']);
    h.speaker.prefetch(['New.']);
    await h.clock.advanceAsync(3000);
    expect(h.voice.calls).toEqual(['Spoken before.', 'Loading now.', 'New.']);
  });

  it('a line that is spoken while it is being prefetched shares that request', async () => {
    h.speaker.prefetch(['Shared.']);
    await h.clock.advanceAsync(300);
    const line = h.say('Shared.');
    await h.clock.advanceAsync(100);
    expect(h.voice.calls).toEqual(['Shared.']);
    expect(h.speaker.state).toBe('speaking');
    await h.clock.advanceAsync(700);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('stands back while a spoken line waits for its audio', async () => {
    h.voice.scripts.set('Urgent.', [{ afterMs: 900, chunk: pcmChunk(100) }]);
    h.say('Urgent.');
    h.speaker.prefetch(['Later one.', 'Later two.']);
    await h.clock.advanceAsync(899);
    // The line the candidate is waiting for has the cloud voice to itself.
    expect(h.voice.calls).toEqual(['Urgent.']);
    await h.clock.advanceAsync(1);
    expect(h.speaker.state).toBe('speaking');
    expect(h.voice.calls).toEqual(['Urgent.', 'Later one.', 'Later two.']);
  });

  it('a spoken line never waits for a free prefetch slot', async () => {
    h.speaker.prefetch(['One.', 'Two.', 'Three.']);
    h.say('Right now.');
    expect(h.voice.calls).toEqual(['One.', 'Two.', 'Right now.']);
  });

  it.each([
    ['muted', (s: SpeakerHarness) => { s.speaker.setMuted(true); }],
    ['offline', (s: SpeakerHarness) => { s.online = false; }],
    ['in browser-voice mode', (s: SpeakerHarness) => { s.speaker.setVoice('browser'); }],
  ])('does nothing when %s', async (_name, arrange) => {
    arrange(h);
    h.speaker.prefetch(['One.', 'Two.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual([]);

    // Nothing was kept for later either: the list is forgotten, not postponed.
    h.online = true;
    h.speaker.setMuted(false);
    h.speaker.setVoice('cloud');
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual([]);
  });

  it.each([
    ['muting', (s: SpeakerHarness) => { s.speaker.setMuted(true); }],
    ['going offline', (s: SpeakerHarness) => { s.online = false; }],
    ['choosing the browser voice', (s: SpeakerHarness) => { s.speaker.setVoice('browser'); }],
  ])('%s drops the lines not yet requested and lets the running requests finish', async (_name, act) => {
    h.speaker.prefetch(['One.', 'Two.', 'Three.', 'Four.']);
    await h.clock.advanceAsync(100);
    act(h);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual(['One.', 'Two.']);
    expect(h.voice.signals.every((signal) => signal?.aborted === false)).toBe(true);

    // The two that were already paid for are in the cache.
    h.online = true;
    h.speaker.setMuted(false);
    h.speaker.setVoice('cloud');
    h.say('One.');
    await flushMicrotasks();
    expect(h.voice.calls).toHaveLength(2);
    expect(h.speaker.state).toBe('speaking');
  });

  it('leaves a failing cloud voice alone: the rest of the list is not requested', async () => {
    h.voice.scripts.set('Two.', [{ afterMs: 100, error: voiceDown() }]);
    h.speaker.prefetch(['One.', 'Two.', 'Three.', 'Four.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual(['One.', 'Two.']);

    // A later list is a fresh attempt.
    h.speaker.prefetch(['Three.']);
    expect(h.voice.calls).toEqual(['One.', 'Two.', 'Three.']);
  });

  it('stops at once when the cloud voice cannot even be asked', async () => {
    h.voice.throwOnCall = voiceDown();
    h.speaker.prefetch(['One.', 'Two.', 'Three.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual(['One.']);
  });

  it('takes the first eight of a long list and drops the rest', async () => {
    h.voice.fallback = [{ afterMs: 10, chunk: pcmChunk(10) }];
    h.speaker.prefetch(Array.from({ length: 40 }, (_unused, i) => `Line ${i}.`));
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual(Array.from({ length: 8 }, (_unused, i) => `Line ${i}.`));

    // The limit is on what waits, not on the session: a later list is taken again.
    h.speaker.prefetch(['Line 20.', 'Line 0.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toHaveLength(9);
    expect(h.voice.calls.at(-1)).toBe('Line 20.');
  });

  it('a prefetched line that is never spoken makes no sound and leaves no timer behind', async () => {
    h.speaker.prefetch(['Never spoken.']);
    await h.clock.advanceAsync(5000);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.clock.timerCount).toBe(0);
  });

  it('never throws, whatever it is given', () => {
    expect(() => { h.speaker.prefetch([]); }).not.toThrow();
    expect(() => { h.speaker.prefetch([42, null, 'Fine.'] as unknown as string[]); }).not.toThrow();
    expect(() => { h.speaker.prefetch(undefined as unknown as string[]); }).not.toThrow();
    expect(h.voice.calls).toEqual(['Fine.']);
  });

  it('falls back to the browser voice when the prefetch of the line being spoken fails', async () => {
    h.voice.scripts.set('Unlucky.', [{ afterMs: 600, error: voiceDown() }]);
    h.speaker.prefetch(['Unlucky.']);
    await h.clock.advanceAsync(500);
    const line = h.say('Unlucky.');
    await h.clock.advanceAsync(100);
    expect(h.synth.texts).toEqual(['Unlucky.']);
    await h.clock.advanceAsync(1000);
    expect(line.result()).toEqual({ voice: 'browser', interrupted: false });
  });
});

describe('speaker: a cancelled cloud request', () => {
  it('is a stop, not a failure: the browser voice does not take the line over', async () => {
    h.voice.fallback = [{ afterMs: 200, error: new AiAbortedError('speak') }];
    const line = h.say('Cancelled.');
    await h.clock.advanceAsync(200);
    expect(line.result()).toEqual({ voice: 'none', interrupted: true });
    expect(h.speaker.state).toBe('idle');

    await h.clock.advanceAsync(5000);
    expect(h.synth.spoken).toHaveLength(0);
    expect(h.ctx.sources).toHaveLength(0);
    expect(h.clock.timerCount).toBe(0);
  });

  it('after some audio, lets what was received play out and still does not fall back', async () => {
    h.voice.fallback = [{ afterMs: 400, chunk: pcmChunk(200) }, { afterMs: 50, error: new AiAbortedError('speak') }];
    const line = h.say('Half, then cancelled.');
    await h.clock.advanceAsync(700);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.synth.spoken).toHaveLength(0);
  });

  it('does not cache the cancelled line: the next request for it asks the cloud again', async () => {
    h.voice.scripts.set('Again.', [{ afterMs: 200, error: new AiAbortedError('speak') }]);
    h.say('Again.');
    await h.clock.advanceAsync(300);
    h.voice.scripts.delete('Again.');
    const line = h.say('Again.');
    await h.clock.advanceAsync(1000);
    expect(h.voice.calls).toEqual(['Again.', 'Again.']);
    expect(line.result()).toEqual({ voice: 'cloud', interrupted: false });
  });

  it('a cancelled prefetch does not count against the cloud voice', async () => {
    h.voice.scripts.set('One.', [{ afterMs: 100, error: new AiAbortedError('speak') }]);
    h.speaker.prefetch(['One.', 'Two.', 'Three.']);
    await h.clock.advanceAsync(5000);
    expect(h.voice.calls).toEqual(['One.', 'Two.', 'Three.']);
  });
});
