import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAbortedError, AiUnavailableError, DEFAULT_ROUTING } from '@/contracts';
import type { AiClient } from '@/contracts';
import { createClient } from './client';
import { ModelError } from './port';
import { FakePort, ManualTimers, MODEL_REPLIES, NEVER, PRIVATE_INPUTS, json, routingWith, testWorld } from './testing';
import type { TestWorld } from './testing';

const [LITE, FLASH] = DEFAULT_ROUTING.cloudModelChain as [string, string];
const INPUT = PRIVATE_INPUTS.classifyUtterance;
const REPLY = MODEL_REPLIES.classifyUtterance;
const REVIEW_INPUT = { statement: 's', entry: 'def f(s: str) -> int', code: 'def f(s):\n    return 0\n', approaches: [{ id: 'a', name: 'a', time: 'O(n)', space: 'O(1)', tier: 'optimal' }] };
const REVIEW_REPLY = json({ time: 'O(n)', space: 'O(1)', approachId: 'a', quality: [], praise: 'Nice.' });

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

describe('on-device task, cloud not allowed (the normal case with Gemini Nano)', () => {
  it('answers on-device with one ONLY_ON_DEVICE call', async () => {
    port.device = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('on_device');
    expect(result.value.category).toBe('approach');
    expect(result.task).toBe('classifyUtterance');
    expect(result.model).toBeUndefined();
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_ON_DEVICE']);
    expect(port.calls[0]?.cloudModel).toBeNull();
    expect(port.calls[0]?.timeoutMs).toBe(DEFAULT_ROUTING.onDeviceTimeoutMs);
    expect(port.calls[0]?.schema).not.toBeNull();
    expect(timers.pending).toBe(0);
  });

  it('falls to the rule when the on-device model throws, without touching the cloud', async () => {
    port.device = () => { throw new ModelError('device', 'unable to create a session'); };
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('rule');
    expect(result.value.category).toBe('thinking');
    expect(port.cloudAsked).toEqual([]);
    expect(port.calls).toHaveLength(1);
  });

  it('falls to the rule when the on-device model hangs, and aborts the call', async () => {
    port.device = () => NEVER;
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(DEFAULT_ROUTING.onDeviceTimeoutMs - 1);
    expect(port.calls[0]?.signal.aborted).toBe(false);
    await timers.advance(1);
    const result = await pending;
    expect(result.source).toBe('rule');
    expect(result.latencyMs).toBe(DEFAULT_ROUTING.onDeviceTimeoutMs);
    expect(port.calls[0]?.signal.aborted).toBe(true);
    expect(port.cloudAsked).toEqual([]);
    expect(timers.pending).toBe(0);
  });

  it('falls to the rule when the model answers with something unusable', async () => {
    port.device = () => 'Sure! The category is probably thinking.';
    expect((await client.run('classifyUtterance', INPUT)).source).toBe('rule');
    port.device = () => json({ category: 'banana', also: [], edgeIds: [] });
    expect((await client.run('classifyUtterance', INPUT)).source).toBe('rule');
    expect(port.cloudAsked).toEqual([]);
  });

  it.each(['downloadable', 'downloading', 'unavailable', 'unsupported'] as const)('makes no call at all when the model is %s', async (availability) => {
    port.availability = availability;
    port.device = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('rule');
    expect(port.calls).toHaveLength(0);
  });

  it('does not wait on an availability probe that never answers', async () => {
    port.probe = () => NEVER;
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(1500);
    expect((await pending).source).toBe('rule');
    expect(port.calls).toHaveLength(0);
  });

  it('opts.deviceOnly keeps the call on the device even when the cloud is allowed', async () => {
    world.state.cloudAllowed = true;
    port.device = () => { throw new ModelError('device', 'boom'); };
    const result = await client.run('classifyUtterance', INPUT, { deviceOnly: true });
    expect(result.source).toBe('rule');
    expect(port.cloudCapable).toHaveLength(0);
  });
});

describe('on-device task, cloud allowed (cloud mode)', () => {
  beforeEach(() => { world.state.cloudAllowed = true; });

  it('uses PREFER_ON_DEVICE and reports on_device when the model is there', async () => {
    port.device = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('on_device');
    expect(port.calls.map((c) => [c.mode, c.cloudModel, c.timeoutMs])).toEqual([['PREFER_ON_DEVICE', LITE, DEFAULT_ROUTING.onDeviceTimeoutMs]]);
  });

  it('lets the SDK fall back to the cloud when there is no on-device model', async () => {
    port.availability = 'unsupported';
    port.cloud = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result).toMatchObject({ source: 'cloud', model: LITE });
    expect(port.calls.map((c) => [c.mode, c.timeoutMs])).toEqual([['PREFER_ON_DEVICE', DEFAULT_ROUTING.cloudTimeoutMs]]);
    expect(world.meter.records[0]).toMatchObject({ source: 'cloud', model: LITE, ok: true });
    expect(world.meter.records[0]?.fellBack).toBeUndefined();
  });

  it('retries in the cloud when the on-device model throws (the SDK does not)', async () => {
    port.device = () => { throw new ModelError('device', 'unable to create a session'); };
    port.cloud = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result).toMatchObject({ source: 'cloud', model: LITE });
    expect(port.calls.map((c) => c.mode)).toEqual(['PREFER_ON_DEVICE', 'ONLY_IN_CLOUD']);
    expect(world.meter.records).toHaveLength(1);
    expect(world.meter.records[0]).toMatchObject({ source: 'cloud', fellBack: true, ok: true });
  });

  it('retries in the cloud when the on-device model times out', async () => {
    port.device = () => NEVER;
    port.cloud = () => REPLY;
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(DEFAULT_ROUTING.onDeviceTimeoutMs);
    const result = await pending;
    expect(result.source).toBe('cloud');
    expect(port.calls[0]?.signal.aborted).toBe(true);
    expect(world.meter.records[0]?.fellBack).toBe(true);
    expect(timers.pending).toBe(0);
  });

  it('goes straight to the cloud when Chrome does not answer the availability probe', async () => {
    port.probe = () => NEVER;
    port.cloud = () => REPLY;
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(1500);
    const result = await pending;
    expect(result).toMatchObject({ source: 'cloud', model: LITE });
    // The hybrid mode would ask Chrome the same unanswered question, so it is skipped.
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_IN_CLOUD']);
    expect(world.meter.records[0]?.fellBack).toBeUndefined();
  });

  it.each([429, 500, 503])('walks the model chain on HTTP %d', async (status) => {
    port.availability = 'unavailable';
    port.cloud = (model) => { if (model === LITE) throw new ModelError('http', 'busy', status); return REPLY; };
    const result = await client.run('classifyUtterance', INPUT);
    expect(result).toMatchObject({ source: 'cloud', model: FLASH });
    // The first model is asked once (through the hybrid call), not again in the walk.
    expect(port.cloudAsked).toEqual([LITE, FLASH]);
  });

  it('walks the chain when a cloud model times out', async () => {
    port.availability = 'unavailable';
    port.cloud = (model) => (model === LITE ? NEVER : REPLY);
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(DEFAULT_ROUTING.cloudTimeoutMs);
    expect((await pending).model).toBe(FLASH);
  });

  it('walks the chain when a cloud model returns unusable output', async () => {
    port.availability = 'unavailable';
    port.cloud = (model) => (model === LITE ? 'not json' : REPLY);
    expect((await client.run('classifyUtterance', INPUT)).model).toBe(FLASH);
  });

  it.each([400, 401, 403])('does not retry HTTP %d: the rule answers', async (status) => {
    port.availability = 'unavailable';
    port.cloud = () => { throw new ModelError('http', 'no', status); };
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('rule');
    expect(port.cloudAsked).toEqual([LITE]);
  });

  it('moves to the next model on HTTP 404, and skips the missing model from then on', async () => {
    port.availability = 'unavailable';
    port.cloud = (model) => { if (model === LITE) throw new ModelError('http', 'models/x is not found', 404); return REPLY; };
    expect((await client.run('classifyUtterance', INPUT)).model).toBe(FLASH);
    expect((await client.run('classifyUtterance', INPUT)).model).toBe(FLASH);
    expect(port.cloudAsked).toEqual([LITE, FLASH, FLASH]);
  });

  it('never rejects: the rule answers when the device and the whole chain fail', async () => {
    port.device = () => { throw new ModelError('device', 'boom'); };
    port.cloud = () => { throw new ModelError('http', 'down', 503); };
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(1000);
    const result = await pending;
    expect(result.source).toBe('rule');
    // One pass over the chain, then one quick retry of the first busy model.
    expect(port.cloudAsked).toEqual([LITE, FLASH, LITE]);
    expect(world.meter.records).toEqual([expect.objectContaining({ source: 'rule', ok: true })]);
    expect(timers.pending).toBe(0);
  });

  it('offline: no cloud attempt at all', async () => {
    world.state.online = false;
    port.device = () => { throw new ModelError('device', 'boom'); };
    port.cloud = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT);
    expect(result.source).toBe('rule');
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_ON_DEVICE']);
    expect(port.cloudAsked).toEqual([]);
  });

  it('opts.forceCloud skips the on-device model', async () => {
    port.device = () => REPLY;
    port.cloud = () => REPLY;
    const result = await client.run('classifyUtterance', INPUT, { forceCloud: true });
    expect(result.source).toBe('cloud');
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_IN_CLOUD']);
    expect(port.deviceAsked).toBe(0);
  });

  it('follows the routing mode from Remote Config', async () => {
    port.device = () => REPLY;
    port.cloud = () => REPLY;

    world.state.routing = routingWith({}, { classifyUtterance: 'ONLY_IN_CLOUD' });
    expect((await client.run('classifyUtterance', INPUT)).source).toBe('cloud');

    world.state.routing = routingWith({}, { classifyUtterance: 'ONLY_ON_DEVICE' });
    port.calls = [];
    expect((await client.run('classifyUtterance', INPUT)).source).toBe('on_device');
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_ON_DEVICE']);

    world.state.routing = routingWith({}, { classifyUtterance: 'PREFER_IN_CLOUD' });
    port.cloud = () => { throw new ModelError('http', 'down', 503); };
    port.calls = [];
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(1000);
    expect((await pending).source).toBe('on_device');
    expect(port.calls.map((c) => c.mode)).toEqual(['ONLY_IN_CLOUD', 'ONLY_IN_CLOUD', 'ONLY_IN_CLOUD', 'ONLY_ON_DEVICE']);
  });
});

describe('cloud-only tasks', () => {
  it('reviewCode walks the interactive chain with the cloud timeout, whatever the privacy clamp says', async () => {
    port.cloud = (model) => { if (model === LITE) throw new ModelError('http', 'busy', 503); return REVIEW_REPLY; };
    const result = await client.run('reviewCode', REVIEW_INPUT);
    expect(result).toMatchObject({ source: 'cloud', model: FLASH, task: 'reviewCode' });
    expect(result.value).toMatchObject({ time: 'O(n)', space: 'O(1)', optimal: true, approachId: 'a' });
    expect(port.calls.map((c) => [c.mode, c.timeoutMs])).toEqual([
      ['ONLY_IN_CLOUD', DEFAULT_ROUTING.cloudTimeoutMs], ['ONLY_IN_CLOUD', DEFAULT_ROUTING.cloudTimeoutMs],
    ]);
    expect(port.availabilityAsked).toBe(0);
  });

  it('finalReport and generateProblem use the strong chain and the long timeout', async () => {
    port.cloud = () => 'nope';
    const outcome = client.run('generateProblem', { topic: 'arrays' }).catch((err: unknown) => err);
    await timers.advance(20_000);
    expect(await outcome).toBeInstanceOf(AiUnavailableError);
    // Unusable answers come back at once, so every round runs: four passes over the chain.
    const chain = DEFAULT_ROUTING.strongModelChain;
    expect(port.cloudAsked).toEqual([...chain, ...chain, ...chain, ...chain]);
    expect(new Set(port.calls.map((c) => c.timeoutMs))).toEqual(new Set([DEFAULT_ROUTING.strongTimeoutMs]));
    expect(timers.pending).toBe(0);
  });

  it('rejects with AiUnavailableError when offline, without calling anything', async () => {
    world.state.online = false;
    const error: unknown = await client.run('reviewCode', REVIEW_INPUT).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AiUnavailableError);
    expect((error as AiUnavailableError).task).toBe('reviewCode');
    expect((error as AiUnavailableError).message).toMatch(/offline/);
    expect(port.calls).toHaveLength(0);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'reviewCode', ok: false })]);
  });

  it('rejects when the whole chain fails, and records the failure once', async () => {
    port.cloud = () => { throw new ModelError('http', 'down', 500); };
    const outcome = client.run('reviewCode', REVIEW_INPUT).catch((err: unknown) => err);
    await timers.advance(1000);
    expect(await outcome).toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([LITE, FLASH, LITE]);
    expect(world.meter.records).toEqual([expect.objectContaining({ task: 'reviewCode', source: 'cloud', model: LITE, ok: false })]);
  });

  it('does not walk the chain on a 4xx', async () => {
    port.cloud = () => { throw new ModelError('http', 'app check', 403); };
    await expect(client.run('reviewCode', REVIEW_INPUT)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(port.cloudAsked).toEqual([LITE]);
  });

  it('stays cloud-only whatever Remote Config says', async () => {
    world.state.routing = routingWith({}, { reviewCode: 'ONLY_ON_DEVICE' });
    port.device = () => REVIEW_REPLY;
    port.cloud = () => REVIEW_REPLY;
    expect((await client.run('reviewCode', REVIEW_INPUT)).source).toBe('cloud');
    expect(port.deviceAsked).toBe(0);
  });

  it('opts.deviceOnly rejects instead of calling the cloud', async () => {
    port.cloud = () => REVIEW_REPLY;
    await expect(client.run('reviewCode', REVIEW_INPUT, { deviceOnly: true })).rejects.toBeInstanceOf(AiUnavailableError);
    expect(port.calls).toHaveLength(0);
  });
});

describe('prefilter, telemetry, cancellation', () => {
  it('a prefilter hit answers as a rule without probing or calling a model', async () => {
    port.device = () => REPLY;
    const result = await client.run('classifyUtterance', { ...INPUT, utterance: "I think I'm done." });
    expect(result).toMatchObject({ source: 'rule', value: { category: 'done' } });
    expect(port.calls).toHaveLength(0);
    expect(port.availabilityAsked).toBe(0);
    expect(world.meter.records).toEqual([{ t: 0, task: 'classifyUtterance', source: 'rule', latencyMs: 0, ok: true }]);
  });

  it('records one call per run with the session time, the measured latency and the real source', async () => {
    world.state.clock = 125;
    port.device = () => new Promise<string>((resolve) => { timers.setTimer(() => resolve(REPLY), 900); });
    const pending = client.run('classifyUtterance', INPUT);
    await timers.advance(900);
    const result = await pending;
    expect(result.latencyMs).toBe(900);
    expect(world.meter.records).toEqual([{ t: 125, task: 'classifyUtterance', source: 'on_device', latencyMs: 900, ok: true }]);
  });

  it('still answers when the meter throws', async () => {
    port.device = () => REPLY;
    world.deps.meter.record = () => { throw new Error('meter broke'); };
    await expect(client.run('classifyUtterance', INPUT)).resolves.toMatchObject({ source: 'on_device' });
  });

  it('asks Chrome for availability once, then reuses the answer until a device call fails', async () => {
    port.device = () => REPLY;
    await client.run('classifyUtterance', INPUT);
    await client.run('classifyUtterance', INPUT);
    expect(port.availabilityAsked).toBe(1);
    port.device = () => { throw new ModelError('device', 'gone'); };
    await client.run('classifyUtterance', INPUT);
    await client.run('classifyUtterance', INPUT);
    expect(port.availabilityAsked).toBe(2);
  });

  it('a cancelled on-device task still resolves, by rule, and stops the model call', async () => {
    port.device = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('classifyUtterance', INPUT, { signal: controller.signal });
    await timers.advance(10);
    controller.abort();
    const result = await pending;
    expect(result.source).toBe('rule');
    expect(port.calls[0]?.signal.aborted).toBe(true);
    expect(timers.pending).toBe(0);
  });

  it('a cancelled cloud-only task rejects with AiAbortedError and does not try the next model', async () => {
    port.cloud = () => NEVER;
    const controller = new AbortController();
    const pending = client.run('reviewCode', REVIEW_INPUT, { signal: controller.signal });
    const outcome = pending.catch((err: unknown) => err);
    await timers.advance(10);
    controller.abort();
    expect(await outcome).toBeInstanceOf(AiAbortedError);
    expect(port.cloudAsked).toEqual([LITE]);
    expect(timers.pending).toBe(0);
    // A cancel is not a cloud failure: nothing to log.
    expect(warnings).toEqual([]);
  });
});

describe('warmUp', () => {
  it('sends one tiny on-device prompt and records nothing', async () => {
    port.device = () => 'ok';
    await client.warmUp();
    expect(port.calls.map((c) => [c.mode, c.cloudModel, c.schema])).toEqual([['ONLY_ON_DEVICE', null, null]]);
    expect(world.meter.records).toHaveLength(0);
  });

  it('tries once more after the known cold-start failure, and swallows errors', async () => {
    let n = 0;
    port.device = () => { n += 1; if (n === 1) throw new ModelError('device', 'unable to create a session'); return 'ok'; };
    await expect(client.warmUp()).resolves.toBeUndefined();
    expect(port.calls).toHaveLength(2);
    port.device = () => { throw new ModelError('device', 'still broken'); };
    await expect(client.warmUp()).resolves.toBeUndefined();
    expect(port.cloudCapable).toHaveLength(0);
  });

  it('does nothing without a ready model, and never uses the cloud', async () => {
    world.state.cloudAllowed = true;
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
