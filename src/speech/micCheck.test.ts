import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiMissError } from '@/contracts';
import type { AiClient, MicCheck, RunOpts, SpeechEngine } from '@/contracts';
import { MIC_CHECK_DEADLINE_MS, MIC_CHECK_PROBLEMS, createMicCheckWith, engineProblem } from './micCheck';
import { FakeMic } from './testing/fakeCapture';
import type { FakeMicOptions } from './testing/fakeCapture';
import { FakeClock, flushMicrotasks } from './testing/fakeClock';

let clock: FakeClock;
let mic: FakeMic;
let calls: { input: { engine: SpeechEngine; audio: Blob; vocabulary: string[]; purpose: string }; opts: RunOpts | undefined }[];
let answer: { text: string; lang: 'en' | 'zh' | 'mixed' } | Error;

const ai: AiClient = {
  run: ((task: string, input: never, opts?: RunOpts) => {
    calls.push({ input, opts });
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve({ value: { ...answer, original: null, engine: 'nano' }, source: 'on_device', latencyMs: 400, task });
  }) as AiClient['run'],
  speakStream: () => { throw new Error('not used'); },
  warmUp: () => Promise.resolve(),
};

function make(opts: FakeMicOptions = {}, client: AiClient = ai): MicCheck {
  mic = new FakeMic(clock, opts);
  return createMicCheckWith({ ai: client, vocabulary: ['coin change', 'amount'] }, {
    now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, capture: mic.deps(),
  });
}

beforeEach(() => {
  clock = new FakeClock();
  calls = [];
  answer = { text: 'I would use dynamic programming.', lang: 'en' };
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('Setup mic test', () => {
  it.each(['whisper', 'nano'] as const)('the chosen engine (%s) hears the clip, and only it', async (engine) => {
    const check = make();
    const started = check.start(engine);
    expect(mic.gumCalls).toHaveLength(1); // inside the click
    await started;
    mic.feed(2000, 0.2, 0.001);
    const result = await check.stop();
    expect(result).toEqual({ heard: 'I would use dynamic programming.', lang: 'en', problem: null });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.input).toMatchObject({ engine, vocabulary: ['coin change', 'amount'], purpose: 'turn' });
    expect(calls[0]?.input.audio.type).toBe('audio/wav');
    expect(calls[0]?.opts?.deadlineMs).toBe(MIC_CHECK_DEADLINE_MS);
    // The microphone is released as soon as the clip is cut.
    expect(mic.track.readyState).toBe('ended');
  });

  it('stops by itself after 10 s', async () => {
    const check = make();
    await check.start('nano');
    mic.feed(10_000, 0.2, 0.001);
    await flushMicrotasks();
    expect(calls).toHaveLength(1);
    expect(mic.track.readyState).toBe('ended');
    expect((await check.stop()).heard).toBe('I would use dynamic programming.');
  });

  it('an engine that does not answer is a plain problem naming it', async () => {
    answer = new AiMissError('hearTurn', 'whisper', 'offline', 'server down');
    const check = make();
    await check.start('whisper');
    mic.feed(1000, 0.2, 0.001);
    expect(await check.stop()).toEqual({ heard: null, lang: null, problem: 'Whisper is not ready.' });
  });

  it('no words heard (an empty answer) is said as such', async () => {
    answer = { text: '', lang: 'en' };
    const check = make();
    await check.start('nano');
    mic.feed(1000, 0.2, 0.001);
    expect((await check.stop()).problem).toBe(MIC_CHECK_PROBLEMS.nothingHeard);
  });

  it('an answer that cannot be used is a failure to hear, not "no words"', async () => {
    answer = new AiMissError('hearTurn', 'nano', 'badOutput', 'a runaway');
    const check = make();
    await check.start('nano');
    mic.feed(1000, 0.2, 0.001);
    expect((await check.stop()).problem).toBe('Gemini Nano could not hear the clip.');
  });

  it('a blocked microphone is a plain problem, and nothing is heard', async () => {
    const check = make({ gum: 'deny' });
    await check.start('nano');
    expect(await check.stop()).toEqual({ heard: null, lang: null, problem: MIC_CHECK_PROBLEMS.denied });
    expect(calls).toHaveLength(0);
  });

  it('a microphone that cannot be opened says why, and nothing is heard', async () => {
    const check = make({ gum: 'fail' });
    await check.start('nano');
    const result = await check.stop();
    expect(result.heard).toBeNull();
    expect(result.problem).toMatch(/microphone/);
    expect(calls).toHaveLength(0);
  });

  it('stop() before start() says it was not started', async () => {
    expect((await make().stop()).problem).toBe(MIC_CHECK_PROBLEMS.notStarted);
  });

  it('dispose() releases the microphone and its timer', async () => {
    const check = make();
    await check.start('nano');
    check.dispose();
    expect(mic.track.readyState).toBe('ended');
    expect(clock.timerCount).toBe(0);
  });

  it('dispose() during hearing cancels the engine call', async () => {
    let seen: RunOpts | undefined;
    const pending: AiClient = {
      ...ai,
      run: ((_task: string, _input: unknown, opts?: RunOpts) => {
        seen = opts;
        return new Promise(() => {});
      }) as AiClient['run'],
    };
    const check = make({}, pending);
    await check.start('nano');
    mic.feed(2000, 0.2, 0.001);
    void check.stop();
    await flushMicrotasks();
    expect(seen?.signal?.aborted).toBe(false);
    check.dispose();
    expect(seen?.signal?.aborted).toBe(true);
  });

  it('engine problems in plain words', () => {
    expect(engineProblem('nano', new AiMissError('hearTurn', 'nano', 'timeout', 'x'))).toBe('Gemini Nano did not answer in time.');
    expect(engineProblem('whisper', new Error('boom'))).toBe('Whisper could not hear the clip.');
  });
});
