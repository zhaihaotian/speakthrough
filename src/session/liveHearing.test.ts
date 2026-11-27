// The captioner on its own: a hand clock, a fake engine that hears the words said inside a range,
// and the voice the test says the candidate makes.

import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { SpeechEngine } from '@/contracts';
import type { SessionCore } from './core';
import type { HearOutcome, HearRequest, Hearing } from './hearing';
import { CAPTION_EVERY_MS, FREEZE_AFTER_MS, createCaptioner } from './liveHearing';
import type { CaptionerInit } from './liveHearing';

const PAD = DEFAULT_ROUTING.hearing.padMs;
const flush = (): Promise<void> => new Promise((r) => { setImmediate(r); });

function rig(engine: SpeechEngine = 'nano', init: Partial<CaptionerInit> = {}) {
  // The stretch starts at 1000 ms on this clock.
  let now = 1000;
  let voicedAt = 0;
  const said: { at: number; word: string }[] = [];
  const requests: HearRequest[] = [];
  /** Outcomes to give instead of hearing the words, oldest first. */
  const script: (HearOutcome | 'hang')[] = [];
  const hangs: (() => void)[] = [];
  /** Requests this says fail, fail (whatever the script). */
  let failWhen: ((request: HearRequest) => boolean) | null = null;
  const captions: string[] = [];
  const hearing: Hearing = {
    engine,
    hear(request) {
      requests.push(request);
      if (failWhen?.(request)) return Promise.resolve({ kind: 'failed', error: 'Gemini Nano could not hear that. Please say it again.' });
      const next = script.shift();
      if (next === 'hang') {
        return new Promise((resolve) => {
          hangs.push(() => resolve({ kind: 'aborted' }));
          request.signal.addEventListener('abort', () => resolve({ kind: 'aborted' }), { once: true });
        });
      }
      if (next) return Promise.resolve(next);
      const text = said.filter((w) => w.at >= request.fromMs && w.at < request.toMs).map((w) => w.word).join(' ');
      return Promise.resolve({ kind: 'heard', heard: { text, lang: 'en', source: 'on_device', engine } });
    },
  };
  const core = { timers: { now: () => now }, deps: { routing: () => DEFAULT_ROUTING } } as unknown as SessionCore;
  const captioner = createCaptioner(core, hearing, {
    purpose: 'turn', startMs: 1000, padStart: true, voicedAt: () => voicedAt, vocabulary: ['coins'],
    onCaption: (text) => { captions.push(text); }, ...init,
  });
  return {
    captioner, requests, script, hangs, captions, said,
    get now() { return now; },
    failFinals() { failWhen = (q) => !q.caption; },
    /** The candidate says `words` from now, one every 300 ms, voiced throughout; polls every 100 ms. */
    async say(words: string): Promise<void> {
      for (const word of words.split(' ')) {
        for (let i = 0; i < 3; i += 1) {
          now += 100;
          voicedAt = now;
          captioner.poll();
          await flush();
        }
        said.push({ at: now - 150, word });
      }
    },
    /** Quiet for `ms`, polling every 100 ms. */
    async quiet(ms: number): Promise<void> {
      for (let t = 0; t < ms; t += 100) {
        now += 100;
        captioner.poll();
        await flush();
      }
    },
    voiced: () => voicedAt,
  };
}

describe('live captions', () => {
  it.each(['whisper', 'nano'] as const)('%s: a caption about every CAPTION_EVERY_MS while new voice arrives, one call at a time', async (engine) => {
    const r = rig(engine);
    await r.say('so dp of i is the fewest coins for i and we fill it');
    const gaps = r.requests.slice(1).map((q, i) => q.toMs - (r.requests[i]?.toMs ?? 0));
    expect(r.requests.length).toBeGreaterThan(1);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(CAPTION_EVERY_MS[engine]);
    expect(r.requests.every((q) => q.caption && q.purpose === 'turn' && q.fromMs === 1000 - PAD)).toBe(true);
    expect(r.captioner.text).not.toBe('');
  });

  it('no voice since the last caption: no call', async () => {
    const r = rig('whisper');
    await r.say('okay so');
    r.captioner.voiceEnded();
    await flush();
    const calls = r.requests.length;
    await r.quiet(5000);
    expect(r.requests).toHaveLength(calls);
  });

  it('the voice ending makes a caption at once; it covers the last voice and is the final text', async () => {
    const r = rig('nano');
    await r.say('is that okay');
    expect(r.captioner.covers(r.voiced())).toBe(false);
    r.captioner.voiceEnded();
    await flush();
    expect(r.captioner.text).toBe('is that okay');
    expect(r.captioner.covers(r.voiced())).toBe(true);
    const calls = r.requests.length;
    const final = await r.captioner.close(r.voiced());
    expect(final).toEqual({ ok: true, text: 'is that okay', lang: 'en', source: 'on_device', engine: 'nano' });
    expect(r.requests).toHaveLength(calls);
  });

  it('voice after the last caption: the close hears the tail itself, as a final hearing', async () => {
    const r = rig('whisper');
    await r.say('so the answer is');
    const final = await r.captioner.close(r.voiced());
    expect(final).toMatchObject({ ok: true, text: 'so the answer is' });
    expect(r.requests.at(-1)).toMatchObject({ caption: false, fromMs: 1000 - PAD, toMs: r.voiced() + PAD });
  });

  it('a call in flight is never doubled; the voice ending during it captions again when it lands', async () => {
    const r = rig('nano');
    r.script.push('hang');
    await r.say('one two three four five six seven');
    expect(r.requests).toHaveLength(1);
    r.captioner.voiceEnded();
    r.hangs[0]?.();
    await flush();
    // The hung call was given up (aborted outcome): the next poll captions.
    await r.quiet(100);
    expect(r.captioner.text).toBe('one two three four five six seven');
  });

  it('a failed caption keeps the last one on show and is not retried at once; a failed final is the error', async () => {
    const r = rig('whisper');
    await r.say('we keep');
    r.captioner.voiceEnded();
    await flush();
    expect(r.captioner.text).toBe('we keep');
    r.script.push({ kind: 'failed', error: 'Whisper could not hear that. Please say it again.' });
    await r.say('a table');
    r.captioner.voiceEnded();
    await flush();
    expect(r.captioner.text).toBe('we keep');
    r.script.push({ kind: 'failed', error: 'Whisper could not hear that. Please say it again.' });
    expect(await r.captioner.close(r.voiced())).toEqual({ ok: false, error: 'Whisper could not hear that. Please say it again.' });
  });
});

describe('freezing a long stretch', () => {
  it.each(['whisper', 'nano'] as const)('%s: past FREEZE_AFTER_MS the text is frozen at a pause in the second half; later captions hear only the rest', async (engine) => {
    const r = rig(engine);
    // Each word takes 300 ms: the pause comes just after half the freeze length, the speech goes past it.
    const half = Math.ceil(FREEZE_AFTER_MS[engine] / 600) + 1;
    const words = Array.from({ length: 2 * half }, (_, i) => `w${i}`);
    await r.say(words.slice(0, half).join(' '));
    await r.quiet(400); // a pause
    await r.say(words.slice(half).join(' '));
    await r.say('x1 x2 x3 x4 x5 x6');
    const freeze = r.requests.find((q) => !q.caption);
    expect(freeze).toBeDefined();
    expect(freeze?.fromMs).toBe(1000 - PAD);
    const cut = freeze?.toMs ?? 0;
    expect(cut - (1000 - PAD)).toBeGreaterThanOrEqual(FREEZE_AFTER_MS[engine] / 2);
    const after = r.requests.slice(r.requests.indexOf(freeze as HearRequest) + 1);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((q) => q.fromMs === cut)).toBe(true);
    r.captioner.voiceEnded();
    await flush();
    const final = await r.captioner.close(r.voiced());
    expect(final).toMatchObject({ ok: true, text: [...words, 'x1', 'x2', 'x3', 'x4', 'x5', 'x6'].join(' ') });
  });

  it('with no pause at all, a clip is cut before it would pass maxClipMs', async () => {
    const r = rig('whisper');
    await r.say(Array.from({ length: 110 }, (_, i) => `w${i}`).join(' '));
    for (const q of r.requests) expect(q.toMs - q.fromMs).toBeLessThanOrEqual(DEFAULT_ROUTING.hearing.maxClipMs);
    expect(r.requests.some((q) => !q.caption)).toBe(true);
  });

  it('a freeze that fails twice (its retry is inside hearing) makes the final text the error', async () => {
    const r = rig('nano');
    r.failFinals();
    await r.say(Array.from({ length: 22 }, (_, i) => `w${i}`).join(' '));
    await r.quiet(400);
    await r.say(Array.from({ length: 22 }, (_, i) => `v${i}`).join(' '));
    expect(r.requests.some((q) => !q.caption)).toBe(true);
    expect(await r.captioner.close(r.voiced())).toEqual({ ok: false, error: 'Gemini Nano could not hear that. Please say it again.' });
  });
});

describe('a Chinese hold inside a turn', () => {
  it('the tail up to the key press is frozen; nothing is heard while held; the tail starts again at the release', async () => {
    const r = rig('whisper');
    await r.say('so first');
    const pressedAt = r.now;
    r.captioner.holdAt(pressedAt);
    await flush();
    expect(r.requests.at(-1)).toMatchObject({ caption: false, toMs: Math.min(pressedAt, r.voiced() + PAD) });
    const calls = r.requests.length;
    await r.quiet(3000);
    expect(r.requests).toHaveLength(calls);
    r.captioner.resumeAt(r.now);
    const resumedAt = r.now;
    await r.say('we sort it');
    r.captioner.voiceEnded();
    await flush();
    expect(r.requests.at(-1)?.fromMs).toBe(resumedAt);
    expect(r.captioner.text).toBe('so first we sort it');
  });
});
