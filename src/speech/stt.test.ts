import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpeechInputWith } from './stt';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakePhrase, FakeRecognition } from './testing/fakeRecognition';
import { listen, startListening } from './testing/sttHarness';

let clock: FakeClock;

beforeEach(() => {
  clock = new FakeClock();
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.stubGlobal('SpeechRecognitionPhrase', FakePhrase);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('speech input: starting', () => {
  it('reports unsupported when the browser has no SpeechRecognition', async () => {
    vi.unstubAllGlobals();
    const speech = createSpeechInputWith(clock);
    expect(speech.state).toBe('unsupported');
    await speech.start();
    expect(speech.state).toBe('unsupported');
    expect(await speech.availability()).toEqual({ supported: false, onDevice: 'unavailable' });
    expect(await speech.install()).toBe(false);
    // The no-ops must be safe too.
    speech.pause('tts');
    speech.resume('tts');
    speech.stop();
  });

  it('falls back to webkitSpeechRecognition', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('webkitSpeechRecognition', FakeRecognition);
    const speech = createSpeechInputWith(clock);
    expect(speech.state).toBe('off');
    await startListening(speech);
    expect(speech.state).toBe('listening');
  });

  it('configures a continuous en-US recogniser on this device when Chrome says the pack is available', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const started = speech.start();
    expect(speech.state).toBe('starting');
    await flushMicrotasks();

    const rec = FakeRecognition.last;
    expect(FakeRecognition.availableCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    expect(rec).toMatchObject({ lang: 'en-US', continuous: true, interimResults: true, processLocally: true, startCalls: 1 });
    expect(speech.local).toBe(true);

    rec.fireStart();
    await started;
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'listening']);
  });

  it.each(['downloadable', 'downloading', 'unavailable'] as const)(
    'recognises without processLocally and reports local = false when the pack is %s and install() fails',
    async (status) => {
      FakeRecognition.availability = status;
      // v0.3: start() installs the pack in the click; only a failed install leaves it off the device.
      FakeRecognition.installResult = false;
      const speech = createSpeechInputWith(clock);
      const rec = await startListening(speech);
      expect(rec.processLocally).toBe(false);
      expect(speech.local).toBe(false);
      expect(speech.state).toBe('listening');
    },
  );

  it('treats a failing availability probe as not on this device', async () => {
    FakeRecognition.availability = new Error('boom');
    const speech = createSpeechInputWith(clock);
    const rec = await startListening(speech);
    expect(rec.processLocally).toBe(false);
    expect(speech.local).toBe(false);
  });

  it('start() resolves even when the permission prompt is never answered', async () => {
    const speech = createSpeechInputWith(clock);
    let resolved = false;
    void speech.start().then(() => { resolved = true; });
    await clock.advanceAsync(7999);
    expect(resolved).toBe(false);
    await clock.advanceAsync(1);
    expect(resolved).toBe(true);
    expect(speech.state).toBe('starting');
  });

  it('a second start() while listening does nothing', async () => {
    const speech = createSpeechInputWith(clock);
    await startListening(speech);
    await speech.start();
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('availability() and install() wrap the static Chrome calls', async () => {
    FakeRecognition.availability = 'downloadable';
    const speech = createSpeechInputWith(clock);
    expect(await speech.availability()).toEqual({ supported: true, onDevice: 'downloadable' });
    expect(speech.local).toBe(false);

    expect(await speech.install()).toBe(true);
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    expect(speech.local).toBe(true);

    FakeRecognition.installResult = new Error('needs a user gesture');
    expect(await speech.install()).toBe(false);
  });
});

describe('speech input: phrases', () => {
  it('biases recognition with the phrases, on-device only', async () => {
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(['sliding window', ' hash map ', 'Sliding Window', '']);
    const rec = await startListening(speech);
    expect(rec.phrases.map((p) => p.phrase)).toEqual(['sliding window', 'hash map']);
  });

  it('wave 4 decision 3: phrases are boosted mildly (2), not 5', async () => {
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(['greedy', 'bottom up']);
    const rec = await startListening(speech);
    expect(rec.phrases.map((p) => (p as unknown as FakePhrase).boost)).toEqual([2, 2]);
  });

  it('sets no phrases when recognition is not on this device', async () => {
    FakeRecognition.availability = 'unavailable';
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(['hash map']);
    const rec = await startListening(speech);
    expect(rec.phrases).toEqual([]);
  });

  it('keeps listening when Chrome rejects the phrases', async () => {
    vi.stubGlobal('SpeechRecognitionPhrase', class { constructor() { throw new TypeError('bad phrase'); } });
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(['hash map']);
    await startListening(speech);
    expect(speech.state).toBe('listening');
  });

  it('drops the phrases after a phrases-not-supported error and restarts', async () => {
    const speech = createSpeechInputWith(clock);
    speech.setPhrases(['hash map']);
    const first = await startListening(speech);
    first.fireError('phrases-not-supported');
    first.fireEnd();
    clock.advance(300);
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    expect(second.phrases).toEqual([]);
  });
});

describe('speech input: results', () => {
  it('emits interim text, speechStart and one merged final after the pause', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const rec = await startListening(speech);

    rec.fireResult({ text: 'so we' });
    rec.fireResult({ text: 'so we keep', confidence: 0.9 }, { text: ' a window', confidence: 0.01 });
    expect(heard.interims).toEqual(['so we', 'so we keep a window']);
    expect(heard.starts).toBe(1);

    rec.fireResult({ text: 'So we keep a window.', final: true, confidence: 0.8 });
    rec.fireResult({ text: 'and move' });
    rec.fireResult({ text: 'And move the left edge.', final: true, confidence: 0.6 });
    clock.advance(1000);

    expect(heard.finals).toHaveLength(1);
    expect(heard.finals[0]).toMatchObject({ text: 'So we keep a window. And move the left edge.' });
    expect(heard.finals[0]?.confidence).toBeGreaterThan(0.6);
    expect(heard.interims.at(-1)).toBe('');
  });

  it('restarts when the session ends by itself and keeps merging across the restart', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const first = await startListening(speech);
    clock.advance(59_000);

    first.fireResult({ text: 'The first half', final: true, confidence: 0.9 });
    first.fireResult({ text: 'and the' });
    clock.advance(100);
    first.fireEnd();

    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    expect(second.startCalls).toBe(1);
    expect(speech.state).toBe('listening');
    expect(heard.states).toEqual(['starting', 'listening']);

    second.fireStart();
    second.fireResult({ text: 'second half.', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['The first half and the second half.']);
  });

  it('promotes an interim it never finalises without restarting, and its late final adds nothing', async () => {
    const speech = createSpeechInputWith(clock);
    const heard = listen(speech);
    const first = await startListening(speech);
    first.fireResult({ text: 'stuck guess' });
    clock.advance(800);
    expect(heard.finals.map((f) => f.text)).toEqual(['stuck guess']);
    // v0.3: no stall abort, the recogniser keeps listening.
    expect(first.abortCalls).toBe(0);

    // Chrome finalises the same result late (after stop() or the next words): nothing twice.
    first.fireResult({ text: 'Stuck guess.', final: true, confidence: 0.9 });
    clock.advance(5000);
    expect(heard.finals).toHaveLength(1);
    expect(FakeRecognition.instances).toHaveLength(1);
  });
});
