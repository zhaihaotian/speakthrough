// The client runs each task on its one engine and rejects when that engine does not answer
// (wave 13: no fallback). Device tasks: ONLY_ON_DEVICE on Gemini Nano. Cloud tasks: ONLY_IN_CLOUD on
// their one model, retried as the same request when the cloud is busy (cloudRun.test.ts has the rounds).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError, AiUnavailableError, CLOUD_TASKS, DEFAULT_ROUTING, DEVICE_TASKS } from '@/contracts';
import type { AiClient } from '@/contracts';
import { createClient } from './client';
import { ModelError } from './port';
import { CLOUD_INPUTS, CLOUD_REPLIES, DEVICE_INPUTS, DEVICE_REPLIES, FakePort, ManualTimers, NEVER, json, routingWith, testWorld } from './testing';
import type { TestWorld } from './testing';

const FLASH = DEFAULT_ROUTING.models.interviewerAct;
const INPUT = DEVICE_INPUTS.refineTurn;
const REPLY = DEVICE_REPLIES.refineTurn;
const REVIEW_INPUT = { statement: 's', entry: 'def f(s: str) -> int', code: 'def f(s):\n    return 0\n', approaches: [{ id: 'a', name: 'a', time: 'O(n)', space: 'O(1)', tier: 'optimal' }] };
const REVIEW_REPLY = json({ time: 'O(n)', space: 'O(1)', approachId: 'a', quality: [], praise: 'Nice.' });
const NOTES = { title: 'T', statement: 's', examples: [], entry: 'def f(s)', constraints: [], approaches: [], hints: [], followUps: [], edgeCases: [] };
/** One valid input per cloud text task. */
const CLOUD_TASK_INPUTS = {
  interviewerAct: { notes: NOTES, facts: [], code: '', transcript: [], earlier: 0, turn: 'Can the string be empty?', note: null },
  howToSay: CLOUD_INPUTS.howToSay,
  coachTurns: CLOUD_INPUTS.coachTurns,
  reviewCode: REVIEW_INPUT,
  finalReport: {
    problem: { title: 'T', statement: 's' }, durationSec: 60, style: { format: 'google', strictness: 'strict', allowRun: true },
    transcript: [], checklist: [], hintsUsed: 0, solutions: [], tips: [], selfAssessment: null,
  },
  generateProblem: { topic: 'arrays' },
} as const;

let world: TestWorld;
let port: FakePort;
let timers: ManualTimers;
let client: AiClient;
let warnings: string[];

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  client = createClient(world.deps, port, timers);
  warnings = [];
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warnings.push(args.map(String).join(' ')); });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function failure(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => 'answered', (err: unknown) => err);
}

describe('Gemini Nano tasks (refineTurn, polishEnglish)', () => {
  it('answer on the device with one ONLY_ON_DEVICE call and no cloud model', async () => {
    port.device = () => REPLY;
    const result = await client.run('refineTurn', INPUT);
    expect(result).toMatchObject({ source: 'on_device', task: 'refineTurn', value: { text: 'I will use a hash map for the window' } });
    expect(result.model).toBeUndefined();
    expect(port.calls.map((c) => [c.mode, c.cloudModel, c.timeoutMs])).toEqual([['ONLY_ON_DEVICE', null, DEFAULT_ROUTING.onDeviceTimeoutMs]]);
    expect(port.calls[0]?.schema).not.toBeNull();
    expect(timers.pending).toBe(0);
  });

  it.each(DEVICE_TASKS)('%s: a failing, hanging or unusable answer rejects; the cloud is never asked', async (task) => {
    port.cloud = () => DEVICE_REPLIES[task];
    port.device = () => { throw new ModelError('device', 'unable to create a session'); };
    expect(await failure(client.run(task, DEVICE_INPUTS[task] as never))).toBeInstanceOf(AiUnavailableError);
    port.device = () => NEVER;
    const hanging = failure(client.run(task, DEVICE_INPUTS[task] as never));
    await timers.advance(DEFAULT_ROUTING.onDeviceTimeoutMs);
    expect(await hanging).toBeInstanceOf(AiUnavailableError);
    port.device = () => 'not json at all';
    expect(await failure(client.run(task, DEVICE_INPUTS[task] as never))).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudCapable).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it.each(['downloadable', 'downloading', 'unavailable', 'unsupported'] as const)('make no call at all when the model is %s, and reject', async (availability) => {
    port.availability = availability;
    port.device = () => REPLY;
    const err = await failure(client.run('refineTurn', INPUT));
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(String((err as Error).message)).toContain(availability);
    expect(port.calls).toHaveLength(0);
  });

  it('do not wait on an availability probe that never answers', async () => {
    port.probe = () => NEVER;
    const pending = failure(client.run('refineTurn', INPUT));
    await timers.advance(1500);
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect(port.calls).toHaveLength(0);
  });

  it('wait in the background queue: a job that cannot start in time is dropped (rejects), never sent elsewhere', async () => {
    world.state.routing = routingWith({ onDeviceTimeoutMs: 20_000 });
    let release: (text: string) => void = () => {};
    port.device = () => new Promise<string>((r) => { release = r; });
    const first = client.run('polishEnglish', DEVICE_INPUTS.polishEnglish);
    const second = failure(client.run('refineTurn', INPUT));
    await timers.advance(10_000);
    expect(await second).toBeInstanceOf(AiUnavailableError);
    release(DEVICE_REPLIES.polishEnglish);
    await expect(first).resolves.toMatchObject({ source: 'on_device' });
    expect(port.cloudCapable).toEqual([]);
  });

  it('ask Chrome for availability once, then reuse the answer until a device call fails', async () => {
    port.device = () => REPLY;
    await client.run('refineTurn', INPUT);
    await client.run('refineTurn', INPUT);
    expect(port.availabilityAsked).toBe(1);
    port.device = () => { throw new ModelError('device', 'gone'); };
    await failure(client.run('refineTurn', INPUT));
    await failure(client.run('refineTurn', INPUT));
    expect(port.availabilityAsked).toBe(2);
  });

  it('a cancelled device task rejects with AiAbortedError and stops the model call', async () => {
    port.device = () => NEVER;
    const controller = new AbortController();
    const pending = failure(client.run('refineTurn', INPUT, { signal: controller.signal }));
    await timers.advance(10);
    controller.abort();
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(port.calls[0]?.signal.aborted).toBe(true);
    expect(timers.pending).toBe(0);
  });
});

describe('cloud tasks', () => {
  it.each(CLOUD_TASKS.filter((t) => t !== 'speak'))('%s runs ONLY_IN_CLOUD on its one model', async (task) => {
    const asked: string[] = [];
    port.cloud = (model, req) => { asked.push(`${req.mode} ${model}`); throw new ModelError('http', 'bad request', 400); };
    await failure(client.run(task, CLOUD_TASK_INPUTS[task] as never));
    expect(asked).toEqual([`ONLY_IN_CLOUD ${DEFAULT_ROUTING.models[task]}`]);
    expect(port.deviceAsked).toBe(0);
  });

  it('interviewerAct, howToSay and reviewCode use the cloud timeout; the report tasks the long one', async () => {
    port.cloud = (_m, req) => (req.prompt.includes('TURNS') ? CLOUD_REPLIES.coachTurns : req.system.includes('Chinese') ? CLOUD_REPLIES.howToSay : REVIEW_REPLY);
    await client.run('reviewCode', REVIEW_INPUT);
    await client.run('howToSay', CLOUD_INPUTS.howToSay);
    await client.run('coachTurns', CLOUD_INPUTS.coachTurns);
    expect(port.calls.map((c) => c.timeoutMs)).toEqual([DEFAULT_ROUTING.cloudTimeoutMs, DEFAULT_ROUTING.cloudTimeoutMs, DEFAULT_ROUTING.strongTimeoutMs]);
  });

  it('answers with the model and source the SDK reported, and records one call', async () => {
    world.state.clock = 42;
    port.cloud = () => REVIEW_REPLY;
    const result = await client.run('reviewCode', REVIEW_INPUT);
    expect(result).toMatchObject({ source: 'cloud', model: FLASH, task: 'reviewCode' });
    expect(world.meter.records).toEqual([{ t: 42, task: 'reviewCode', source: 'cloud', model: FLASH, latencyMs: 0, ok: true }]);
  });

  it('a model name from Remote Config replaces the default; there is still one model', async () => {
    world.state.routing = routingWith({}, { reviewCode: 'gemini-3.5-flash-lite' });
    port.cloud = () => { throw new ModelError('http', 'high demand', 503); };
    const pending = failure(client.run('reviewCode', REVIEW_INPUT));
    await timers.advance(1000);
    expect(await pending).toBeInstanceOf(AiUnavailableError);
    expect([...new Set(port.cloudAsked)]).toEqual(['gemini-3.5-flash-lite']);
  });

  it.each([429, 500, 503])('HTTP %d: the same model once more after a short pause, then the failure', async (status) => {
    port.cloud = () => { throw new ModelError('http', 'high demand', status); };
    const pending = failure(client.run('reviewCode', REVIEW_INPUT));
    await timers.advance(1000);
    const err = await pending;
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([FLASH, FLASH]);
    expect(port.deviceAsked).toBe(0);
  });

  it.each([400, 401, 403])('HTTP %d: no retry, the failure at once', async (status) => {
    port.cloud = () => { throw new ModelError('http', 'refused', status); };
    expect(await failure(client.run('reviewCode', REVIEW_INPUT))).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([FLASH]);
  });

  it('a timeout or an unusable answer of an interactive task is the failure, with no other model asked', async () => {
    port.cloud = () => NEVER;
    const slow = failure(client.run('reviewCode', REVIEW_INPUT));
    await timers.advance(DEFAULT_ROUTING.cloudTimeoutMs);
    expect(await slow).toBeInstanceOf(AiUnavailableError);
    port.cloud = () => 'not json';
    expect(await failure(client.run('reviewCode', REVIEW_INPUT))).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([FLASH, FLASH]);
    expect(port.deviceAsked).toBe(0);
  });

  it('offline: rejects without a request and records the failed call', async () => {
    world.state.online = false;
    port.cloud = () => REVIEW_REPLY;
    const err = await failure(client.run('reviewCode', REVIEW_INPUT));
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(String((err as Error).message)).toContain('offline');
    expect(port.calls).toEqual([]);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'reviewCode', source: 'cloud', ok: false })]);
  });

  it('a cancelled cloud task rejects with AiAbortedError, is not retried and logs nothing', async () => {
    port.cloud = () => NEVER;
    const controller = new AbortController();
    const outcome = failure(client.run('reviewCode', REVIEW_INPUT, { signal: controller.signal }));
    await timers.advance(10);
    controller.abort();
    expect(await outcome).toBeInstanceOf(AiAbortedError);
    expect(port.cloudAsked).toEqual([FLASH]);
    expect(timers.pending).toBe(0);
    expect(warnings).toEqual([]);
  });
});

describe('telemetry', () => {
  it('records one call per run with the session time, the measured latency and the real source', async () => {
    world.state.clock = 125;
    port.device = () => new Promise<string>((resolve) => { timers.setTimer(() => resolve(REPLY), 900); });
    const pending = client.run('refineTurn', INPUT);
    await timers.advance(900);
    expect((await pending).latencyMs).toBe(900);
    expect(world.meter.records).toEqual([{ t: 125, task: 'refineTurn', source: 'on_device', latencyMs: 900, ok: true }]);
  });

  it('still answers when the meter throws', async () => {
    port.device = () => REPLY;
    world.deps.meter.record = () => { throw new Error('meter broke'); };
    await expect(client.run('refineTurn', INPUT)).resolves.toMatchObject({ source: 'on_device' });
  });
});

describe('warmUp', () => {
  it('sends one tiny on-device prompt and records nothing', async () => {
    port.device = () => 'ok';
    await client.warmUp();
    expect(port.calls.map((c) => [c.mode, c.cloudModel, c.schema])).toEqual([['ONLY_ON_DEVICE', null, null]]);
    expect(world.meter.records).toHaveLength(0);
  });

  it('tries the same call once more after the known cold-start failure, and swallows errors', async () => {
    let n = 0;
    port.device = () => { n += 1; if (n === 1) throw new ModelError('device', 'unable to create a session'); return 'ok'; };
    await expect(client.warmUp()).resolves.toBeUndefined();
    expect(port.calls).toHaveLength(2);
    port.device = () => { throw new ModelError('device', 'still broken'); };
    await expect(client.warmUp()).resolves.toBeUndefined();
    expect(port.cloudCapable).toHaveLength(0);
  });

  it('does nothing without a ready model', async () => {
    port.availability = 'downloadable';
    port.cloud = () => 'ok';
    await client.warmUp();
    expect(port.calls).toHaveLength(0);
  });

  it('is safe to call repeatedly: concurrent calls share one prompt', async () => {
    port.device = () => 'ok';
    await Promise.all([client.warmUp(), client.warmUp(), client.warmUp()]);
    expect(port.calls).toHaveLength(1);
  });

  it('gives up quietly when the model hangs', async () => {
    port.device = () => NEVER;
    const pending = client.warmUp();
    await timers.advance(DEFAULT_ROUTING.onDeviceTimeoutMs);
    await expect(pending).resolves.toBeUndefined();
    expect(port.calls).toHaveLength(1);
    expect(timers.pending).toBe(0);
  });
});
