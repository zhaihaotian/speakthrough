import { beforeEach, describe, expect, it } from 'vitest';
import type { Readiness } from '@/contracts';
import { ModelError } from './port';
import { AVAILABILITY_TIMEOUT_MS, createReadinessWith } from './readiness';
import { FakePort, ManualTimers, NEVER, testWorld } from './testing';
import { FakeLanguageModel } from './testingDevice';
import type { TestWorld } from './testing';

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
  it('is true online with a Firebase AI instance, and spends no model request', async () => {
    port.cloud = () => 'ok';
    expect(await readiness.cloud()).toBe(true);
    expect(port.calls).toHaveLength(0);
    expect(timers.pending).toBe(0);
  });

  it('is false offline, without calling anything', async () => {
    world.state.online = false;
    expect(await readiness.cloud()).toBe(false);
    expect(world.state.getAiCalls).toBe(0);
    expect(port.calls).toHaveLength(0);
  });

  it('is false when Firebase is not set up', async () => {
    world.deps.getAi = () => { throw new Error('Firebase is not initialised'); };
    expect(await readiness.cloud()).toBe(false);
    expect(port.calls).toHaveLength(0);
  });
});

describe('onDeviceAudio (v0.3)', () => {
  it.each(['unavailable', 'downloadable', 'downloading', 'available'] as const)('reports %s for audio + English text input', async (state) => {
    const lm = new FakeLanguageModel();
    lm.audio = state;
    const audio = createReadinessWith(world.deps, port, timers, lm);
    expect(await audio.onDeviceAudio()).toBe(state);
    expect(lm.availabilityAsked).toEqual([{ expectedInputs: [{ type: 'audio' }, { type: 'text', languages: ['en'] }] }]);
  });

  it("reports 'unsupported' without a LanguageModel, and 'not_responding' after the same timeout as onDevice", async () => {
    expect(await createReadinessWith(world.deps, port, timers, null).onDeviceAudio()).toBe('unsupported');
    const lm = new FakeLanguageModel();
    lm.availability = () => NEVER;
    const pending = createReadinessWith(world.deps, port, timers, lm).onDeviceAudio();
    await timers.advance(AVAILABILITY_TIMEOUT_MS);
    expect(await pending).toBe('not_responding');
  });
});

describe('downloadOnDeviceAudio', () => {
  /** A LanguageModel whose create() reports download progress through its monitor first. */
  function downloading(fractions: number[], after: AvailabilityStatus = 'available'): FakeLanguageModel {
    const lm = new FakeLanguageModel();
    lm.audio = 'downloadable';
    const create = lm.create.bind(lm);
    lm.create = (options) => {
      const listeners: ((e: ProgressEvent) => void)[] = [];
      options.monitor?.({ addEventListener: (_type: string, cb: (e: ProgressEvent) => void) => { listeners.push(cb); } } as unknown as CreateMonitor);
      for (const loaded of fractions) for (const cb of listeners) cb({ loaded } as ProgressEvent);
      lm.audio = after;
      return create(options);
    };
    return lm;
  }

  it('creates one audio session with a monitor, reports progress forward only, destroys it and ends at 1', async () => {
    const lm = downloading([0, 0.3, 0.2, 0.9]);
    const seen: number[] = [];
    await createReadinessWith(world.deps, port, timers, lm).downloadOnDeviceAudio((f) => seen.push(f));
    expect(seen).toEqual([0, 0.3, 0.9, 1]);
    expect(lm.creates).toHaveLength(1);
    expect(lm.creates[0]?.expectedInputs).toEqual([{ type: 'audio' }, { type: 'text', languages: ['en'] }]);
    expect(lm.sessions[0]?.destroyed).toBe(true);
  });

  it('rejects when audio input is still not available afterwards', async () => {
    const lm = downloading([0.5], 'downloading');
    await expect(createReadinessWith(world.deps, port, timers, lm).downloadOnDeviceAudio(() => {})).rejects.toThrow(/downloading/);
  });

  it('rejects when the session cannot be created, and without Gemini Nano', async () => {
    const lm = new FakeLanguageModel();
    lm.createFails = true;
    await expect(createReadinessWith(world.deps, port, timers, lm).downloadOnDeviceAudio(() => {})).rejects.toThrow(/unable to create/);
    await expect(createReadinessWith(world.deps, port, timers, null).downloadOnDeviceAudio(() => {})).rejects.toThrow(/no Gemini Nano/);
  });
});
