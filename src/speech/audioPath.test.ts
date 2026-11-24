// Acceptance 25 (speech): the app-owned audio path.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioPath, SpeechInput } from '@/contracts';
import { CAPTURE_REASONS } from './capture/capture';
import { sharedCapture } from './capture/shared';
import { readWav } from './pcm';
import { createSpeechInputWith } from './stt';
import { FakeMic } from './testing/fakeCapture';
import type { FakeMicOptions } from './testing/fakeCapture';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakePhrase, FakeRecognition } from './testing/fakeRecognition';
import { listen } from './testing/sttHarness';

let clock: FakeClock;
let mic: FakeMic;

function make(opts: FakeMicOptions = {}): SpeechInput {
  mic = new FakeMic(clock, opts);
  return createSpeechInputWith({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    capture: mic.deps(),
  });
}

/** start() in a click, the recogniser's start event, and the first audio through the worklet. */
async function startLive(speech: SpeechInput): Promise<FakeRecognition> {
  const started = speech.start();
  await flushMicrotasks();
  const rec = FakeRecognition.last;
  rec.fireStart();
  await started;
  mic.feed(100, 0, 0.001);
  return rec;
}

function paths(speech: SpeechInput): AudioPath[] {
  const out: AudioPath[] = [];
  speech.on('audio', (p) => { out.push(p); });
  return out;
}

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

describe('A25 (speech part): one microphone, opened in the Start click', () => {
  it('A25: getUserMedia once, with install() and AudioContext.resume() in the same synchronous click', async () => {
    FakeRecognition.availability = 'downloadable'; // a new origin (measured)
    const speech = make({ contextState: 'suspended' });
    const started = speech.start();
    // Nothing awaited yet: all three already happened inside the click.
    expect(mic.gumCalls).toEqual([{ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }]);
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    expect(mic.log).toEqual(['getUserMedia', 'context', 'resume']);
    expect(mic.ctx.sampleRate).toBe(48_000);

    await flushMicrotasks();
    FakeRecognition.last.fireStart();
    await started;
    expect(speech.local).toBe(true); // install() made the pack available
    speech.stop();
    expect(mic.gumCalls).toHaveLength(1);
    expect(mic.track.readyState).toBe('ended');
  });

  it('A25: skips install() when Chrome already said the pack is available, and resume() when the context runs', async () => {
    const speech = make({ contextState: 'running' });
    expect(await speech.availability()).toEqual({ supported: true, onDevice: 'available' });
    void speech.start();
    expect(FakeRecognition.installCalls).toEqual([]);
    expect(mic.log).toEqual(['getUserMedia', 'context']);
  });

  it('A25: the pack status probed at construction lets the click skip install(); unknown or downloadable installs', async () => {
    mic = new FakeMic(clock, {});
    const env = { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, capture: mic.deps() };
    const probed = createSpeechInputWith({ ...env, probeOnCreate: true });
    await flushMicrotasks();
    void probed.start();
    expect(FakeRecognition.installCalls).toEqual([]);
    probed.stop();

    FakeRecognition.availability = 'downloadable';
    mic = new FakeMic(clock, {});
    const fresh = createSpeechInputWith({ ...env, capture: mic.deps(), probeOnCreate: true });
    await flushMicrotasks();
    void fresh.start();
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    fresh.stop();
  });

  it('A25: recogniser restarts and pauses reuse the one track; unspokenPunctuation is never set', async () => {
    const speech = make();
    const audio = paths(speech);
    const first = await startLive(speech);
    expect(first.startTracks).toEqual([mic.track]);
    expect(speech.audio).toEqual({ capture: 'live', trackFed: true, punctuation: false, reason: null });
    expect(audio.at(-1)).toEqual(speech.audio);

    clock.advance(59_000);
    first.fireEnd(); // Chrome ends sessions by itself
    const second = FakeRecognition.last;
    expect(second).not.toBe(first);
    expect(second.startTracks).toEqual([mic.track]);

    speech.pause('tts');
    second.fireEnd();
    speech.resume('tts');
    const third = FakeRecognition.last;
    expect(third.startTracks).toEqual([mic.track]);
    expect(mic.gumCalls).toHaveLength(1);
    for (const rec of FakeRecognition.instances) expect('unspokenPunctuation' in rec).toBe(false);
  });

  it('A25: phrases go in with boost 2 (wave 4 decision 3), capped at 100, applied at the next restart', async () => {
    const speech = make();
    const first = await startLive(speech);
    speech.setPhrases(Array.from({ length: 150 }, (_, i) => `term ${i}`));
    expect(first.phrases).toEqual([]);
    clock.advance(59_000);
    first.fireEnd();
    expect(FakeRecognition.last).not.toBe(first);
    const next = FakeRecognition.last;
    expect(next.phrases).toHaveLength(100);
    expect(next.phrases[0]).toMatchObject({ phrase: 'term 0', boost: 2 });
  });

  it('A25: start(track) throwing falls back to start() with trackFed false; captions still work', async () => {
    FakeRecognition.trackThrows = new Error('NotSupportedError');
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    expect(rec.startTracks).toEqual([undefined]);
    expect(speech.audio).toEqual({ capture: 'live', trackFed: false, punctuation: false, reason: null });
    rec.fireResult({ text: 'hello there' });
    expect(heard.interims.at(-1)).toBe('hello there');
    clock.advance(59_000);
    rec.fireEnd();
    expect(FakeRecognition.last).not.toBe(rec);
    // Later restarts do not try the track again.
    expect(FakeRecognition.last.startTracks).toEqual([undefined]);
  });

  it('A25: getUserMedia failing → recogniserOnly with a plain reason; captions and finals still flow', async () => {
    const speech = make({ gum: 'fail' });
    const heard = listen(speech);
    const audio = paths(speech);
    const started = speech.start();
    await flushMicrotasks();
    const rec = FakeRecognition.last;
    rec.fireStart();
    await started;
    expect(rec.startTracks).toEqual([undefined]);
    expect(speech.state).toBe('listening');
    expect(speech.audio).toEqual({ capture: 'recogniserOnly', trackFed: false, punctuation: false, reason: CAPTURE_REASONS.micFailed });
    expect(audio.at(-1)?.capture).toBe('recogniserOnly');
    expect(await speech.clip(0, 1000)).toBeNull();

    clock.advance(500);
    rec.fireResult({ text: 'so the answer' });
    // Without the VAD, lastVoiceAt is the last change of words.
    expect(speech.lastVoiceAt()).toBe(500);
    clock.advance(800);
    expect(heard.finals.map((f) => f.text)).toEqual(['so the answer']);
  });

  it('A25: the AudioWorklet failing → recogniserOnly; the recogniser keeps the track', async () => {
    const speech = make({ addModule: 'reject' });
    const started = speech.start();
    await flushMicrotasks();
    FakeRecognition.last.fireStart();
    await started;
    await flushMicrotasks();
    expect(speech.audio).toEqual({ capture: 'recogniserOnly', trackFed: true, punctuation: false, reason: CAPTURE_REASONS.workletFailed });
    expect(await speech.clip(0, 1000)).toBeNull();
  });

  it('A25: a context that never delivers audio is recogniserOnly after 2.5 s', async () => {
    const speech = make();
    const started = speech.start();
    await flushMicrotasks();
    FakeRecognition.last.fireStart();
    await started;
    expect(speech.audio.capture).toBe('off');
    clock.advance(2500);
    expect(speech.audio).toMatchObject({ capture: 'recogniserOnly', reason: CAPTURE_REASONS.noAudio });
  });

  it('A25: a refused microphone is the denied state, and no recogniser is opened', async () => {
    const speech = make({ gum: 'deny' });
    const heard = listen(speech);
    await speech.start();
    expect(speech.state).toBe('denied');
    expect(heard.states).toEqual(['starting', 'denied']);
    expect(FakeRecognition.instances).toHaveLength(0);
    expect(speech.audio.capture).toBe('off');
  });

  it('A25: start() resolves while the microphone prompt stays open, and listens once it is answered', async () => {
    const speech = make({ gum: 'hang' });
    let resolved = false;
    void speech.start().then(() => { resolved = true; });
    await clock.advanceAsync(8000);
    expect(resolved).toBe(true);
    expect(speech.state).toBe('starting');
    expect(FakeRecognition.instances).toHaveLength(0);
    mic.grant();
    await flushMicrotasks();
    expect(FakeRecognition.last.startTracks).toEqual([mic.track]);
  });

  it('A25: the track ending (unplugged) switches to recogniserOnly and the next session uses its own mic', async () => {
    const speech = make();
    const rec = await startLive(speech);
    mic.track.fireEnded();
    expect(speech.audio).toMatchObject({ capture: 'recogniserOnly', reason: CAPTURE_REASONS.ended });
    clock.advance(59_000);
    rec.fireEnd();
    expect(FakeRecognition.last).not.toBe(rec);
    expect(FakeRecognition.last.startTracks).toEqual([undefined]);
  });
});

describe('A25 (speech part): no words lost, none twice', () => {
  it('A25: no word loss on a stall: a stable interim is promoted at 800 ms and the recogniser keeps running', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    rec.fireResult({ text: 'I think we use', final: true, confidence: 0.9 });
    rec.fireResult({ text: 'dynamic programming' });
    clock.advance(799);
    expect(heard.finals).toHaveLength(0);
    clock.advance(1);
    expect(heard.finals.map((f) => f.text)).toEqual(['I think we use dynamic programming']);
    expect(rec.abortCalls).toBe(0);
    expect(rec.stopCalls).toBe(0);
    expect(FakeRecognition.instances).toHaveLength(1);
  });

  it('A25: a promoted interim is not repeated by its late final; only words beyond it count', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    rec.fireResult({ text: 'line eleven' });
    clock.advance(800);
    expect(heard.finals.map((f) => f.text)).toEqual(['line eleven']);

    // The same result keeps growing as an interim: only the new words are shown.
    rec.fireResult({ text: 'line eleven has a' });
    expect(heard.interims.at(-1)).toBe('has a');
    rec.fireResult({ text: 'line eleven has a bug', final: true, confidence: 0.8 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['line eleven', 'has a bug']);

    // A final that only confirms promoted words adds nothing.
    rec.fireResult({ text: 'okay' });
    clock.advance(800);
    rec.fireResult({ text: 'Okay.', final: true, confidence: 0.9 });
    clock.advance(5000);
    expect(heard.finals.map((f) => f.text)).toEqual(['line eleven', 'has a bug', 'okay']);
  });

  it('A25: a promoted guess split over two results is finalised in one without repeats, and the next words keep their first word', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    // Chrome shows one guess as a stable part and an unstable tail.
    rec.fireResult({ text: 'coins is' }, { text: ' like' });
    clock.advance(800);
    expect(heard.finals.map((f) => f.text)).toEqual(['coins is like']);
    // It finalises all of it in the first index; the tail index is reused by new speech.
    rec.fireResult({ text: 'coins is like', final: true, confidence: 0.9 });
    rec.fireResult({ text: 'how many' });
    expect(heard.interims.at(-1)).toBe('how many');
    rec.fireResult({ text: 'how many ways', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['coins is like', 'how many ways']);
  });

  it('A25: a promoted split guess finalised piece by piece is not repeated', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    rec.fireResult({ text: 'coins is' }, { text: ' like' });
    clock.advance(800);
    rec.fireResult({ text: 'coins', final: true, confidence: 0.9 }, { text: ' is like that' });
    expect(heard.interims.at(-1)).toBe('that');
    rec.fireResult({ text: 'is like that', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['coins is like', 'that']);
  });

  it('A25: a promoted guess Chrome takes back does not eat the next words', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    rec.fireResult({ text: 'okay', final: true, confidence: 0.9 });
    rec.fireResult({ text: 'um so' });
    clock.advance(800);
    expect(heard.finals.map((f) => f.text)).toEqual(['okay um so']);
    // The guess is dropped (a noise first heard as words), then real speech reuses the index.
    rec.fireResult();
    rec.fireResult({ text: 'line eleven' });
    expect(heard.interims.at(-1)).toBe('line eleven');
    rec.fireResult({ text: 'line eleven', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['okay um so', 'line eleven']);
  });

  it('A25: a promoted guess Chrome shortens only keeps the words still shown as emitted', async () => {
    const speech = make();
    const heard = listen(speech);
    const rec = await startLive(speech);
    rec.fireResult({ text: 'um so' });
    clock.advance(800);
    rec.fireResult({ text: 'um' });
    rec.fireResult({ text: 'um line eleven', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['um so', 'line eleven']);
  });

  it('A25: words still interim when the session ends are kept, and the new session starts a clean index space', async () => {
    const speech = make();
    const heard = listen(speech);
    const first = await startLive(speech);
    clock.advance(59_000);
    first.fireResult({ text: 'first words' });
    clock.advance(800); // promoted (index 0 of the old session)
    first.fireResult({ text: 'first words and more' });
    first.fireEnd();
    const second = FakeRecognition.last;
    second.fireStart();
    second.fireResult({ text: 'fresh start', final: true, confidence: 0.9 });
    clock.advance(1000);
    expect(heard.finals.map((f) => f.text)).toEqual(['first words', 'and more fresh start']);
  });
});

describe('A25 (speech part): VAD, lastVoiceAt and clips over the owned track', () => {
  it('A25: voice events and lastVoiceAt come from the energy VAD', async () => {
    const speech = make();
    const voice: boolean[] = [];
    speech.on('voice', (v) => { voice.push(v); });
    await startLive(speech);
    mic.feed(1000, 0, 0.001);
    mic.feed(400, 0.3, 0.001);
    const spokeUntil = clock.now();
    mic.feed(600, 0, 0.001);
    expect(voice).toEqual([true, false]);
    expect(Math.abs(speech.lastVoiceAt() - spokeUntil)).toBeLessThan(25);
  });

  it('A25: no voice and no lastVoiceAt update while paused for the interviewer or the Chinese hold', async () => {
    const speech = make();
    const voice: boolean[] = [];
    speech.on('voice', (v) => { voice.push(v); });
    await startLive(speech);
    mic.feed(1000, 0, 0.001);
    for (const reason of ['tts', 'zh'] as const) {
      speech.pause(reason);
      mic.feed(1000, 0.3, 0.001);
      expect(voice).toEqual([]);
      expect(speech.lastVoiceAt()).toBe(0);
      speech.resume(reason);
      mic.feed(500, 0, 0.001);
    }
  });

  it('A25: clip() cuts the owned audio by performance.now() times as a 16 kHz mono WAV', async () => {
    const speech = make();
    await startLive(speech);
    mic.feed(3000, 0.2, 0.001);
    const now = clock.now();
    const blob = await speech.clip(now - 2000, now - 1000);
    expect(blob?.type).toBe('audio/wav');
    const wav = readWav(new Uint8Array(await blob!.arrayBuffer()));
    expect(wav?.format).toMatchObject({ sampleRate: 16_000, channels: 1, bitsPerSample: 16 });
    // 1 s at 16 kHz, give or take the sample that straddles a border.
    expect(Math.abs(wav!.samples.byteLength / 2 - 16_000)).toBeLessThanOrEqual(1);
  });

  it('A25: the Chinese hold can borrow the live track and clips; stop() withdraws them', async () => {
    const speech = make();
    await startLive(speech);
    expect(sharedCapture()?.track()).toBe(mic.track);
    speech.stop();
    expect(sharedCapture()).toBeNull();
    expect(speech.audio.capture).toBe('off');
  });
});
