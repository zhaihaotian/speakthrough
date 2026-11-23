import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import type { Readiness } from '@/contracts';
import { ModelError } from './port';
import { AVAILABILITY_TIMEOUT_MS, createReadinessWith } from './readiness';
import { FakePort, ManualTimers, NEVER, testWorld } from './testing';
import type { TestWorld } from './testing';

const [LITE, FLASH] = DEFAULT_ROUTING.cloudModelChain as [string, string];

let world: TestWorld;
let port: FakePort;
let timers: ManualTimers;
let readiness: Readiness;

beforeEach(() => {
  world = testWorld();
  port = new FakePort();
  timers = new ManualTimers();
  readiness = createReadinessWith(world.deps, port, timers);
});

describe('onDevice', () => {
  it.each(['unsupported', 'unavailable', 'downloadable', 'downloading', 'available'] as const)('reports %s', async (state) => {
    port.availability = state;
    expect(await readiness.onDevice()).toBe(state);
    expect(timers.pending).toBe(0);
  });

  it("reports 'not_responding' when Chrome does not answer within the timeout", async () => {
    port.probe = () => NEVER;
    const pending = readiness.onDevice();
    await timers.advance(AVAILABILITY_TIMEOUT_MS - 1);
    let done = false;
    void pending.then(() => { done = true; });
    await timers.advance(0);
    expect(done).toBe(false);
    await timers.advance(1);
    expect(await pending).toBe('not_responding');
  });

  it("reports 'unavailable' when the probe throws or answers something unknown", async () => {
    port.probe = () => Promise.reject(new Error('NotSupportedError'));
    expect(await readiness.onDevice()).toBe('unavailable');
    port.probe = () => Promise.resolve('readily' as unknown as AvailabilityStatus);
    expect(await readiness.onDevice()).toBe('unavailable');
  });
});

describe('downloadOnDevice', () => {
  it('reports progress from 0 to 1, forward only, and ends at 1', async () => {
    port.download = async (onProgress) => { for (const f of [0, 0.2, 0.1, 0.2, 0.6, 1.4, Number.NaN]) onProgress(f); };
    const seen: number[] = [];
    await readiness.downloadOnDevice((fraction) => seen.push(fraction));
    expect(seen).toEqual([0, 0.2, 0.6, 1]);
  });

  it('reports 1 when the model was already there', async () => {
    const seen: number[] = [];
    await readiness.downloadOnDevice((fraction) => seen.push(fraction));
    expect(seen).toEqual([1]);
  });

  it('rejects when the download fails', async () => {
    port.download = () => Promise.reject(new ModelError('device', 'Requires a user gesture'));
    await expect(readiness.downloadOnDevice(() => {})).rejects.toThrow(/user gesture/);
  });
});

describe('cloud', () => {
  it('is true when a tiny cloud call succeeds, and sends no user data', async () => {
    port.cloud = () => 'ok';
    expect(await readiness.cloud()).toBe(true);
    expect(port.calls.map((c) => [c.mode, c.cloudModel, c.timeoutMs, c.schema])).toEqual([['ONLY_IN_CLOUD', LITE, DEFAULT_ROUTING.cloudTimeoutMs, null]]);
    expect(timers.pending).toBe(0);
  });

  it('is false offline, without calling anything', async () => {
    world.state.online = false;
    port.cloud = () => 'ok';
    expect(await readiness.cloud()).toBe(false);
    expect(port.calls).toHaveLength(0);
  });

  it('walks the chain when the first model is overloaded', async () => {
    port.cloud = (model) => { if (model === LITE) throw new ModelError('http', 'high demand', 500); return 'ok'; };
    expect(await readiness.cloud()).toBe(true);
    expect(port.cloudAsked).toEqual([LITE, FLASH]);
  });

  it('is false when App Check rejects the call (403), without trying further', async () => {
    port.cloud = () => { throw new ModelError('http', 'App Check', 403); };
    expect(await readiness.cloud()).toBe(false);
    expect(port.cloudAsked).toEqual([LITE]);
  });

  it('is false when every model times out', async () => {
    port.cloud = () => NEVER;
    const pending = readiness.cloud();
    await timers.advance(DEFAULT_ROUTING.cloudTimeoutMs * 2);
    expect(await pending).toBe(false);
    expect(timers.pending).toBe(0);
  });
});
