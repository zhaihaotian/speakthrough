// Things a caller should not do, or that only happen on a bad day: re-entrant calls from inside
// listeners, doubled calls, events in the wrong order. Nothing here may hang, leak or speak twice.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpokenInfo } from '@/contracts';
import { createSpeechInputWith } from './stt';
import { micState, restartDelay } from './sttSession';
import { pcmChunk } from './testing/audioFixtures';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';
import { FakeDetectorApi, FakeTranslatorApi } from './testing/fakeTranslation';
import { voiceDown } from './testing/fakeVoiceAi';
import { createSpeakerHarness } from './testing/speakerHarness';
import { listen, startListening } from './testing/sttHarness';
import { createZhHelpWith } from './zhHelp';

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
    expect(second.result()).toEqual({ voice: 'cloud', interrupted: false });
    expect(h.voice.calls).toEqual(['Flaky.']);
    expect(h.synth.spoken).toHaveLength(0);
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

  it('a very long line does not stall the browser voice and can be stopped', async () => {
    const h = createSpeakerHarness();
    h.online = false;
    const line = h.say('word '.repeat(20_000));
    await h.clock.advanceAsync(10);
    expect(h.synth.spoken).toHaveLength(1);
    expect(h.synth.spoken[0]?.text.length).toBeLessThanOrEqual(220);
    h.speaker.stop();
    await flushMicrotasks();
    expect(line.result()).toEqual({ voice: 'browser', interrupted: true });
  });

  it('an online check that throws counts as online', async () => {
    const h = createSpeakerHarness();
    const speaker = h.another({ audioContext: () => h.ctx, synth: () => h.synth });
    Object.defineProperty(h, 'online', { get: () => { throw new Error('navigator is gone'); } });
    void speaker.speak('Still here.');
    expect(h.voice.calls).toEqual(['Still here.']);
  });
});

describe('speech input under abuse', () => {
  let clock: FakeClock;

  beforeEach(() => {
    clock = new FakeClock();
    FakeRecognition.reset();
    vi.stubGlobal('SpeechRecognition', FakeRecognition);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('start() twice at once opens one recogniser and both calls resolve', async () => {
    const speech = createSpeechInputWith(clock);
    const a = speech.start();
    const b = speech.start();
    await flushMicrotasks();
    expect(FakeRecognition.instances).toHaveLength(1);
    FakeRecognition.last.fireStart();
    await Promise.all([a, b]);
    expect(speech.state).toBe('listening');
  });

  it('pause, stop, start, and the late resume of the interrupted caller: one recogniser, listening', async () => {
    const speech = createSpeechInputWith(clock);
    const first = await startListening(speech);
    speech.pause('tts');
    speech.stop();
    const started = speech.start();
    await flushMicrotasks();
    speech.resume('tts');
    first.fireEnd();
    const second = FakeRecognition.last;
    second.fireStart();
    await started;
    expect(speech.state).toBe('listening');
    expect(FakeRecognition.live).toEqual([second]);
  });

  it('an end that fires twice and an error after the end do not open a second recogniser', async () => {
    const speech = createSpeechInputWith(clock);
    const first = await startListening(speech);
    clock.advance(5000);
    first.fireEnd();
    const second = FakeRecognition.last;
    first.fireEnd();
    first.fireError('network');
    first.fireStart();
    first.fireResult({ text: 'ghost', final: true, confidence: 0.9 });
    clock.advance(5000);
    expect(FakeRecognition.last).toBe(second);
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(speech.state).toBe('listening');
  });

  it('a final listener that stops the input gets what was heard so far and nothing after', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const rec = await startListening(speech);
    speech.on('final', () => { speech.stop(); });
    rec.fireResult({ text: 'Done.', final: true, confidence: 0.9 }, { text: 'and more', final: true, confidence: 0.9 });
    clock.advance(1000);
    rec.fireResult({ text: 'after the stop', final: true, confidence: 0.9 });
    clock.advance(5000);
    expect(heard.finals.map((f) => f.text)).toEqual(['Done. and more']);
    expect(speech.state).toBe('off');
    rec.fireEnd();
    expect(clock.timerCount).toBe(0);
  });

  it('stop() without start(), twice, and resume() without pause() are harmless', () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    speech.stop();
    speech.stop();
    speech.resume('tts');
    speech.resume('user');
    expect(speech.state).toBe('off');
    expect(heard.states).toEqual([]);
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(clock.timerCount).toBe(0);
  });

  it('phrases that are missing or not text are ignored; the good ones still bias recognition', async () => {
    vi.stubGlobal('SpeechRecognitionPhrase', class { constructor(public phrase: string, public boost: number) {} });
    const speech = createSpeechInputWith(clock);
    // A generated or pasted problem may come without speechPhrases, or with junk in them.
    expect(() => { speech.setPhrases(undefined as unknown as string[]); }).not.toThrow();
    expect(() => { speech.setPhrases('hash map' as unknown as string[]); }).not.toThrow();
    expect(() => { speech.setPhrases([42, null, ' hash   map ', { phrase: 'x' }, 'two pointers'] as unknown as string[]); }).not.toThrow();
    const rec = await startListening(speech);
    expect(rec.phrases.map((p) => p.phrase)).toEqual(['hash map', 'two pointers']);
  });

  it('a thousand phrases are cut down before they reach the recogniser', async () => {
    vi.stubGlobal('SpeechRecognitionPhrase', class { constructor(public phrase: string, public boost: number) {} });
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(Array.from({ length: 1000 }, (_unused, i) => `phrase ${i}`));
    const rec = await startListening(speech);
    expect(rec.phrases).toHaveLength(100);
  });
});

describe('the state the input reports', () => {
  const facts = { supported: true, blocked: false, wanted: true, paused: false, failures: 0, everStarted: true };

  it('puts the most decisive fact first', () => {
    expect(micState(facts)).toBe('listening');
    expect(micState({ ...facts, everStarted: false })).toBe('starting');
    expect(micState({ ...facts, failures: 3 })).toBe('error');
    expect(micState({ ...facts, failures: 3, paused: true })).toBe('paused');
    expect(micState({ ...facts, paused: true, wanted: false })).toBe('off');
    expect(micState({ ...facts, paused: true, blocked: true, wanted: false })).toBe('denied');
    expect(micState({ ...facts, blocked: true, supported: false })).toBe('unsupported');
  });

  it('waiting for the permission prompt is starting, never denied or error', () => {
    expect(micState({ ...facts, everStarted: false, failures: 0 })).toBe('starting');
    expect(micState({ ...facts, everStarted: false, failures: 2 })).toBe('starting');
  });

  it('restarts at once after a healthy session, after a short wait otherwise', () => {
    expect(restartDelay(0, false)).toBe(0);
    expect(restartDelay(0, true)).toBe(250);
    expect([1, 2, 3, 4, 5, 6, 60].map((n) => restartDelay(n, false))).toEqual([300, 600, 1200, 2400, 5000, 5000, 5000]);
  });
});

describe('Chinese help under abuse', () => {
  let clock: FakeClock;
  let translator: FakeTranslatorApi;

  const make = () => createZhHelpWith({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    translator: () => translator as unknown as TranslatorStatic,
    detector: () => new FakeDetectorApi() as unknown as LanguageDetectorStatic,
  });

  beforeEach(() => {
    clock = new FakeClock();
    translator = new FakeTranslatorApi();
    FakeRecognition.reset();
    vi.stubGlobal('SpeechRecognition', FakeRecognition);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('the key pressed again while the first release still waits for its last words: two separate results', async () => {
    const zh = make();
    const begun = zh.begin(() => {});
    const first = FakeRecognition.last;
    first.fireStart();
    await begun;
    first.fireResult({ text: '第一句', final: true });

    const firstEnd = zh.end();
    const begunAgain = zh.begin(() => {});
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    second.fireStart();
    await begunAgain;
    expect(zh.active).toBe(true);

    first.fireEnd();
    expect(await firstEnd).toEqual({ zh: '第一句', en: 'EN[第一句]' });
    // The first release finishing must not take the second hold down with it.
    expect(zh.active).toBe(true);

    second.fireResult({ text: '第二句', final: true });
    const secondEnd = zh.end();
    second.fireEnd();
    expect(await secondEnd).toEqual({ zh: '第二句', en: 'EN[第二句]' });
    expect(zh.active).toBe(false);
  });

  it('end() twice: the second finds nothing', async () => {
    const zh = make();
    const begun = zh.begin(() => {});
    const rec = FakeRecognition.last;
    rec.fireStart();
    await begun;
    rec.fireResult({ text: '你好', final: true });
    const a = zh.end();
    const b = zh.end();
    rec.fireEnd();
    expect(await a).toEqual({ zh: '你好', en: 'EN[你好]' });
    expect(await b).toBeNull();
  });

  it('two translations at once share one translator', async () => {
    const zh = make();
    expect(await Promise.all([zh.translate('你好'), zh.translate('再见')])).toEqual(['EN[你好]', 'EN[再见]']);
    expect(translator.createCalls).toHaveLength(1);
  });

  it('a hold that failed leaves Chinese help usable for the next hold', async () => {
    const zh = make();
    const failed = zh.begin(() => {});
    FakeRecognition.last.fireError('language-not-supported');
    await expect(failed).rejects.toThrow(/Chinese speech pack is not installed/);
    expect(zh.active).toBe(false);
    expect(await zh.end()).toBeNull();

    const begun = zh.begin(() => {});
    const rec = FakeRecognition.last;
    rec.fireStart();
    await begun;
    expect(zh.active).toBe(true);
  });
});
