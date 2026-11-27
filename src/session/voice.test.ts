import { describe, expect, it, vi } from 'vitest';
import type { SpeakOpts, Speaker, SpokenInfo } from '@/contracts';
import type { LineInit, SessionCore } from './core';
import { FakeClock } from './testkit/clock';
import { createTimers } from './timers';
import { createVoice, VOICE_FAILED_NOTE } from './voice';

/** A speaker whose lines play until the test ends them. */
function scriptedSpeaker() {
  const calls: { text: string; opts: SpeakOpts | undefined }[] = [];
  let pending: ((info: SpokenInfo) => void) | null = null;
  const speaker: Speaker & { calls: typeof calls; prefetched: string[][]; unlocks: number; stops: number; end(info?: Partial<SpokenInfo>): void } = {
    state: 'idle',
    calls,
    prefetched: [],
    unlocks: 0,
    stops: 0,
    speak(text, opts) {
      calls.push({ text, opts });
      pending?.({ voice: 'none', interrupted: true });
      return new Promise<SpokenInfo>((resolve) => { pending = resolve; });
    },
    stop() {
      speaker.stops += 1;
      pending?.({ voice: 'none', interrupted: true });
      pending = null;
    },
    unlock() { speaker.unlocks += 1; },
    prefetch(texts) { speaker.prefetched.push(texts); },
    on: () => () => {},
    end(info = {}) {
      const resolve = pending;
      pending = null;
      resolve?.({ voice: 'cloud', interrupted: false, ...info });
    },
  };
  return speaker;
}

function setup() {
  const clock = new FakeClock();
  const timers = createTimers({ now: clock.now, setInterval: clock.setInterval, clearInterval: clock.clearInterval });
  const held = new Set<string>();
  const speech = {
    log: [] as string[],
    /** The candidate is making a sound: the VAD hears it while the microphone is not paused. */
    talking: false,
    voicedAt: 0,
    pause(reason: string) { speech.log.push(`pause:${reason}`); held.add(reason); },
    resume(reason: string) { speech.log.push(`resume:${reason}`); held.delete(reason); },
    lastVoiceAt: () => (speech.talking && held.size === 0 ? clock.now() : speech.voicedAt),
  };
  const speaker = scriptedSpeaker();
  const lines: LineInit[] = [];
  const mic: boolean[] = [];
  const view = { status: 'live' };
  const counted = { cloudLines: 0, noted: 0 };
  const memory = {
    get cloudVoiceLines() { return counted.cloudLines; },
    set cloudVoiceLines(n: number) { counted.cloudLines = n; },
  };
  const core = {
    deps: { speech, speaker },
    timers,
    store: { get: () => view },
    memory,
    alive: () => true,
    live: () => view.status === 'live',
    setMic: (flags: { speaking?: boolean }) => { if (flags.speaking !== undefined) mic.push(flags.speaking); },
    addLine: (init: LineInit) => { lines.push(init); return init; },
    noteCloudVoice: () => { counted.noted += 1; },
  } as unknown as SessionCore;
  const voice = createVoice(core);
  return { clock, speech, speaker, voice, lines, mic, view, counted, notes: () => lines.filter((l) => l.who === 'system').map((l) => l.text) };
}

describe('voice: the microphone waits while the interviewer speaks', () => {
  it('pauses the microphone for the whole line, so it never hears the interviewer', async () => {
    const h = setup();
    const done = h.voice.speak('Here is the problem.');
    await h.clock.advance(0);
    expect(h.speech.log).toEqual(['pause:tts']);
    expect(h.voice.speaking).toBe(true);
    expect(h.mic).toEqual([true]);

    h.speaker.end();
    await expect(done).resolves.toEqual({ interrupted: false });
    expect(h.speech.log).toEqual(['pause:tts', 'resume:tts']);
    expect(h.voice.speaking).toBe(false);
    expect(h.mic).toEqual([true, false]);
  });

  it('a replay over a line keeps the microphone paused until the last one ends', async () => {
    const h = setup();
    const first = h.voice.speak('Here is the problem.');
    await h.clock.advance(0);
    const replay = h.voice.speak('Here is the problem.', { rate: 0.8 });
    await h.clock.advance(0);
    await expect(first).resolves.toEqual({ interrupted: true });
    expect(h.speech.log).toEqual(['pause:tts']);
    expect(h.speaker.calls.map((c) => c.opts)).toEqual([{}, { rate: 0.8 }]);

    h.speaker.end();
    await replay;
    expect(h.speech.log).toEqual(['pause:tts', 'resume:tts']);
    expect(h.voice.speaking).toBe(false);
  });

  it('release() gives the microphone back if a line still holds it', async () => {
    const h = setup();
    void h.voice.speak('A long line.');
    await h.clock.advance(0);
    h.voice.release();
    h.voice.release();
    expect(h.speech.log).toEqual(['pause:tts', 'resume:tts']);
  });
});

describe('voice: a line the voice could not play', () => {
  it('says so under the caption and gives the microphone back', async () => {
    const h = setup();
    const done = h.voice.speak('Can you walk me through it?');
    await h.clock.advance(0);
    h.speaker.end({ voice: 'none', failed: true });
    await expect(done).resolves.toEqual({ interrupted: false, failed: true });
    expect(h.notes()).toEqual([VOICE_FAILED_NOTE]);
    expect(h.speech.log).toEqual(['pause:tts', 'resume:tts']);
    expect(h.counted.cloudLines).toBe(0);
  });

  it('a speaker that throws is a failed line too, never a silent one', async () => {
    const h = setup();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.speaker.speak = () => Promise.reject(new Error('audio device lost'));
    await expect(h.voice.speak('Hi.')).resolves.toEqual({ interrupted: false, failed: true });
    expect(h.notes()).toEqual([VOICE_FAILED_NOTE]);
    expect(h.speech.log).toEqual(['pause:tts', 'resume:tts']);
  });

  it('after the interview, a failed line adds no note', async () => {
    const h = setup();
    const done = h.voice.speak('Goodbye.');
    await h.clock.advance(0);
    h.view.status = 'ended';
    h.speaker.end({ voice: 'none', failed: true });
    await done;
    expect(h.notes()).toEqual([]);
  });

  it('a speaker that never settles is stopped by the deadlock guard', async () => {
    const h = setup();
    const done = h.voice.speak('Hello.');
    await h.clock.advance(60_000);
    await expect(done).resolves.toEqual({ interrupted: true });
    expect(h.speaker.stops).toBe(1);
    expect(h.voice.speaking).toBe(false);
  });
});

describe('voice: a reply that yields', () => {
  it('counts as talked into when the candidate is still talking as the microphone reopens', async () => {
    const h = setup();
    const done = h.voice.speak('Okay, and then?', { yields: true });
    await h.clock.advance(0);
    h.speech.talking = true;
    h.speaker.end();
    await h.clock.advance(300);
    await expect(done).resolves.toEqual({ interrupted: false, talkedInto: true });
  });

  it('counts as said when no voice follows it, or when it does not yield', async () => {
    const h = setup();
    const quiet = h.voice.speak('Okay, and then?', { yields: true });
    await h.clock.advance(0);
    h.speaker.end();
    await h.clock.advance(300);
    await expect(quiet).resolves.toEqual({ interrupted: false });

    const plain = h.voice.speak('Go ahead.');
    await h.clock.advance(0);
    h.speech.talking = true;
    h.speaker.end();
    await expect(plain).resolves.toEqual({ interrupted: false });
  });

  it('voice heard before the line ended is not taken for talking into it', async () => {
    const h = setup();
    h.speech.voicedAt = 50;
    await h.clock.advance(100);
    const done = h.voice.speak('Okay, and then?', { yields: true });
    await h.clock.advance(0);
    h.speaker.end();
    await h.clock.advance(300);
    await expect(done).resolves.toEqual({ interrupted: false });
  });
});

describe('voice: the floor and the rest', () => {
  it('reads quiet from the VAD: quiet before any voice, then minQuietMs after the last voiced frame', async () => {
    const h = setup();
    expect(h.voice.isQuiet(1000)).toBe(true);
    await h.clock.advance(500);
    h.speech.voicedAt = h.clock.now();
    expect(h.voice.isQuiet(1000)).toBe(false);
    await h.clock.advance(999);
    expect(h.voice.isQuiet(1000)).toBe(false);
    await h.clock.advance(1);
    expect(h.voice.isQuiet(1000)).toBe(true);
  });

  it('counts the lines heard in the cloud voice, and times the lines', async () => {
    const h = setup();
    expect(h.voice.msSinceLine()).toBe(Number.POSITIVE_INFINITY);
    expect(h.voice.lastLineStartMs()).toBe(Number.NEGATIVE_INFINITY);
    await h.clock.advance(1000);
    const done = h.voice.speak('Sounds good.');
    await h.clock.advance(400);
    expect(h.voice.msSinceLine()).toBe(0);
    h.speaker.end();
    await done;
    await h.clock.advance(250);
    expect(h.voice.lastLineStartMs()).toBe(1000);
    expect(h.voice.msSinceLine()).toBe(250);
    expect(h.counted).toEqual({ cloudLines: 1, noted: 1 });
  });

  it('unlock() starts the speaker\'s audio; prefetch asks for each line once, only while preparing or live', async () => {
    const h = setup();
    h.voice.unlock();
    expect(h.speaker.unlocks).toBe(1);

    h.voice.prefetch(['Go ahead and code it.', '  ', 'Go ahead and code it.']);
    h.voice.prefetch(['Go ahead and code it.']);
    expect(h.speaker.prefetched).toEqual([['Go ahead and code it.']]);

    // A line already spoken is not fetched again.
    const done = h.voice.speak('Sounds good.');
    await h.clock.advance(0);
    h.speaker.end();
    await done;
    h.voice.prefetch(['Sounds good.']);
    expect(h.speaker.prefetched).toHaveLength(1);

    h.view.status = 'ended';
    h.voice.prefetch(['Thanks.']);
    expect(h.speaker.prefetched).toHaveLength(1);
  });
});
