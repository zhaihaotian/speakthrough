import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiMissError } from '@/contracts';
import type { AiClient, MicCheck, RunOpts } from '@/contracts';
import { MIC_CHECK_PROBLEMS, createMicCheckWith } from './micCheck';
import { FakeMic } from './testing/fakeCapture';
import type { FakeMicOptions } from './testing/fakeCapture';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';
import { FakeRecognition } from './testing/fakeRecognition';

let clock: FakeClock;
let mic: FakeMic;
let calls: { input: unknown; opts: RunOpts | undefined }[];
let answer: { text: string; lang: 'en' | 'zh' | 'mixed' } | Error;

const ai: AiClient = {
  run: ((task: string, input: unknown, opts?: RunOpts) => {
    calls.push({ input, opts });
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve({ value: { ...answer, original: null }, source: 'on_device', latencyMs: 400, task });
  }) as AiClient['run'],
  speakStream: () => { throw new Error('not used'); },
  warmUp: () => Promise.resolve(),
};

function make(opts: FakeMicOptions = {}): MicCheck {
  mic = new FakeMic(clock, opts);
  return createMicCheckWith({ ai, vocabulary: ['coin change', 'amount'] }, {
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, capture: mic.deps(),
  });
}

beforeEach(() => {
  clock = new FakeClock();
  calls = [];
  answer = { text: 'I would use dynamic programming.', lang: 'en' };
  FakeRecognition.reset();
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mic check (P1)', () => {
  it('shows the draft live, then what the on-device model heard in the same audio', async () => {
    const check = make();
    const drafts: string[] = [];
    check.onDraft((t) => { drafts.push(t); });
    const started = check.start();
    expect(mic.gumCalls).toHaveLength(1); // inside the click
    await started;
    const rec = FakeRecognition.last;
    expect(rec.startTracks).toEqual([mic.track]);
    mic.feed(2000, 0.2, 0.001);
    rec.fireResult({ text: 'I would use dynamic' });
    expect(drafts.at(-1)).toBe('I would use dynamic');

    const stopped = check.stop();
    rec.fireResult({ text: 'I would use dynamic programming', final: true });
    rec.fireEnd();
    const result = await stopped;
    expect(result).toEqual({ draft: 'I would use dynamic programming', heard: 'I would use dynamic programming.', lang: 'en', problem: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.opts?.engines).toEqual(['device']);
    expect(calls[0]?.opts?.signal).toBeInstanceOf(AbortSignal);
    // The recogniser runs on the device only (rule 8).
    expect(rec.processLocally).toBe(true);
    expect(calls[0]?.input).toMatchObject({ vocabulary: ['coin change', 'amount'], purpose: 'turn' });
    expect((calls[0]?.input as { audio: Blob }).audio.type).toBe('audio/wav');
    // The microphone is released as soon as the clip is cut.
    expect(mic.track.readyState).toBe('ended');
  });

  it('stops by itself after 10 s', async () => {
    const check = make();
    await check.start();
    mic.feed(10_000, 0.2, 0.001);
    await flushMicrotasks();
    expect(FakeRecognition.last.stopCalls).toBe(1);
  });

  it('heard is null with a plain problem when the on-device model cannot hear', async () => {
    answer = new AiMissError('hearTurn', 'device', 'unavailable', 'no audio model');
    const check = make();
    await check.start();
    mic.feed(1000, 0.2, 0.001);
    const stopped = check.stop();
    FakeRecognition.last.fireEnd();
    expect(await stopped).toMatchObject({ heard: null, problem: MIC_CHECK_PROBLEMS.noModel });
  });

  it('a blocked microphone is a plain problem, and nothing is heard', async () => {
    const check = make({ gum: 'deny' });
    await check.start();
    expect(await check.stop()).toEqual({ draft: '', heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.denied });
    expect(calls).toHaveLength(0);
  });

  it('without its own capture it still shows the draft and says why nothing was heard', async () => {
    const check = make({ gum: 'fail' });
    await check.start();
    const rec = FakeRecognition.last;
    expect(rec.startTracks).toEqual([undefined]);
    rec.fireResult({ text: 'hello', final: true });
    const stopped = check.stop();
    rec.fireEnd();
    const result = await stopped;
    expect(result.draft).toBe('hello');
    expect(result.heard).toBeNull();
    expect(result.problem).toMatch(/microphone/);
    expect(calls).toHaveLength(0);
  });

  it('dispose() releases the microphone and stops the recogniser', async () => {
    const check = make();
    await check.start();
    check.dispose();
    expect(mic.track.readyState).toBe('ended');
    expect(FakeRecognition.last.abortCalls).toBe(1);
    expect(clock.timerCount).toBe(0);
  });
  it('installs the speech pack inside the click, then drafts on the device (new origin says downloadable)', async () => {
    FakeRecognition.availability = 'downloadable';
    const check = make();
    const started = check.start();
    // Synchronously, in the same click as getUserMedia: Chrome allows install() only in a gesture.
    expect(mic.gumCalls).toHaveLength(1);
    expect(FakeRecognition.installCalls).toEqual([{ langs: ['en-US'], processLocally: true }]);
    await started;
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.last.processLocally).toBe(true);
    check.dispose();
  });

  it('never starts a server recogniser: without the on-device pack there is no draft, and hearing still runs', async () => {
    FakeRecognition.availability = 'downloadable';
    FakeRecognition.installResult = false;
    const check = make();
    await check.start();
    expect(FakeRecognition.installCalls).toHaveLength(1);
    expect(FakeRecognition.instances).toHaveLength(0);
    mic.feed(2000, 0.2, 0.001);
    const result = await check.stop();
    expect(result.draft).toBe('');
    expect(result.heard).toBe('I would use dynamic programming.');
    expect(result.problem).toBe(MIC_CHECK_PROBLEMS.noRecogniser);
    expect(calls[0]?.opts?.engines).toEqual(['device']);
  });

  it('dispose() during hearing cancels the on-device call', async () => {
    let seen: RunOpts | undefined;
    const pending: AiClient = {
      ...ai,
      run: ((_task: string, _input: unknown, opts?: RunOpts) => {
        seen = opts;
        return new Promise(() => {});
      }) as AiClient['run'],
    };
    mic = new FakeMic(clock, {});
    const check = createMicCheckWith({ ai: pending, vocabulary: [] }, {
      now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, capture: mic.deps(),
    });
    await check.start();
    mic.feed(2000, 0.2, 0.001);
    const rec = FakeRecognition.last;
    void check.stop();
    rec.fireEnd();
    await flushMicrotasks();
    expect(seen?.signal?.aborted).toBe(false);
    check.dispose();
    expect(seen?.signal?.aborted).toBe(true);
  });
});
