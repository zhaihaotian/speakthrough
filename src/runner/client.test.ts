// Loading, the job queue, status and dispose, with a fake worker and a manual clock: no Pyodide,
// no real time. The watchdog has its own file (watchdog.test.ts).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Problem } from '@/contracts';
import { DISPOSED_MESSAGE } from './client';
import { TEST_LIMITS, TINY_PROBLEM, createRig, scripted, settle } from './fixtures/fakes';
import { RunnerError } from './index';

describe('loading', () => {
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown): void => { rejections.push(reason); };

  beforeEach(() => {
    rejections.length = 0;
    process.on('unhandledRejection', onRejection);
  });

  afterEach(() => {
    process.off('unhandledRejection', onRejection);
  });

  it('creates no worker until it is needed, then loads once', async () => {
    const rig = createRig();
    expect(rig.runner.status).toBe('idle');
    expect(rig.workers).toHaveLength(0);

    const first = rig.runner.preload();
    expect(rig.runner.status).toBe('loading');
    expect(rig.runner.preload()).toBe(first);
    await first;
    expect(rig.runner.preload()).toBe(first);

    expect(rig.statuses).toEqual(['idle', 'loading', 'ready']);
    expect(rig.workers).toHaveLength(1);
    expect(rig.ops()).toEqual(['init']);
    expect(rig.clock.pending()).toBe(0);
    expect(rig.runner.lastError).toBeNull();
  });

  it('reports a failed load as error, keeps the message, and tries again on the next call', async () => {
    let attempts = 0;
    const rig = createRig(scripted({
      init: () => {
        attempts += 1;
        return attempts === 1 ? { error: 'Failed to fetch pyodide.mjs', crashed: true } : undefined;
      },
    }));

    await expect(rig.runner.preload()).rejects.toThrow('Python could not load: Failed to fetch pyodide.mjs');
    expect(rig.runner.status).toBe('error');
    expect(rig.runner.lastError).toBe('Python could not load: Failed to fetch pyodide.mjs');
    expect(rig.workers[0]?.terminated).toBe(true);

    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.fatal).toBeNull();
    expect(result.cases).toHaveLength(2);
    expect(rig.workers).toHaveLength(2);
    expect(rig.runner.status).toBe('ready');
    expect(rig.runner.lastError).toBeNull();
    expect(rig.statuses).toEqual(['idle', 'loading', 'error', 'loading', 'running', 'ready']);
  });

  it('rejects every kind of job when Python cannot load, instead of blaming the code', async () => {
    const rig = createRig(scripted({ init: () => ({ error: 'offline', crashed: true }) }));
    await expect(rig.runner.run('code', TINY_PROBLEM, ['1'])).rejects.toThrow('Python could not load: offline');
    await expect(rig.runner.judge('code', TINY_PROBLEM)).rejects.toThrow('Python could not load: offline');
    const validation = rig.runner.validate(TINY_PROBLEM);
    await expect(validation).rejects.toBeInstanceOf(RunnerError);
    await expect(validation).rejects.toThrow('Python could not load: offline');
    expect(rig.runner.status).toBe('error');
    // Each job made its own attempt and left no worker behind.
    expect(rig.workers).toHaveLength(3);
    expect(rig.workers.every((worker) => worker.terminated)).toBe(true);
  });

  it('gives up on a load that never answers', async () => {
    const rig = createRig(scripted({ init: () => 'hang' }));
    const loading = rig.runner.preload();
    rig.clock.advance(TEST_LIMITS.initTimeoutMs - 1);
    expect(rig.runner.status).toBe('loading');
    rig.clock.advance(1);
    await expect(loading).rejects.toThrow('Python did not load within 60 s.');
    expect(rig.runner.status).toBe('error');
    expect(rig.worker().terminated).toBe(true);
  });

  it('reports a worker that cannot be constructed', async () => {
    const rig = createRig(scripted(), () => { throw new Error('Web Workers are not available in this browser.'); });
    await expect(rig.runner.preload()).rejects.toThrow('The Python worker could not start');
    expect(rig.runner.status).toBe('error');
    expect(rig.runner.lastError).toContain('Web Workers are not available');
  });

  it('reports a worker that dies while loading', async () => {
    const rig = createRig(scripted({ init: () => 'die' }));
    await expect(rig.runner.preload()).rejects.toThrow('The Python worker failed to start: worker exploded');
    expect(rig.runner.status).toBe('error');
  });

  it('does not leak a rejection when nobody awaits preload', async () => {
    const rig = createRig(scripted({ init: () => ({ error: 'offline', crashed: true }) }));
    void rig.runner.preload();
    await settle();
    await settle();
    expect(rig.runner.status).toBe('error');
    expect(rejections).toEqual([]);
  });

  it('starts one worker even when a status listener asks for a preload again', async () => {
    const rig = createRig();
    const inner: Array<Promise<void>> = [];
    rig.runner.onStatus((status) => { if (status === 'loading') inner.push(rig.runner.preload()); });
    const outer = rig.runner.preload();
    expect(inner).toEqual([outer]);
    await outer;
    expect(rig.workers).toHaveLength(1);
    expect(rig.ops()).toEqual(['init']);
  });

  it('goes back to idle when an idle worker dies, and loads again on demand', async () => {
    const rig = createRig();
    await rig.runner.preload();
    rig.worker().onerror?.({ message: 'out of memory' });
    expect(rig.runner.status).toBe('idle');
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases).toHaveLength(2);
    expect(rig.workers).toHaveLength(2);
  });
});

describe('queue and status', () => {
  it('runs one job at a time, in the order they were asked for', async () => {
    const rig = createRig(scripted({ prepare: (payload) => (payload.code === 'first' ? 'hold' : undefined) }));
    await rig.runner.preload();
    const done: string[] = [];
    const first = rig.runner.run('first', TINY_PROBLEM, []).then((result) => { done.push('first'); return result; });
    const second = rig.runner.run('second', TINY_PROBLEM, ['7']).then((result) => { done.push('second'); return result; });
    await settle();

    // The first job is waiting for Python; nothing of the second one has been sent.
    expect(rig.ops()).toEqual(['init', 'prepare']);
    expect(rig.runner.status).toBe('running');
    expect(done).toEqual([]);

    rig.worker().release();
    expect((await first).cases).toHaveLength(2);
    expect((await second).cases).toHaveLength(3);
    expect(done).toEqual(['first', 'second']);
    expect(rig.ops()).toEqual(['init', 'prepare', 'runCase', 'runCase', 'prepare', 'runCase', 'runCase', 'runCase']);
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready', 'running', 'ready']);
    expect(rig.workers).toHaveLength(1);
  });

  it('shows loading, not running, while a job waits for the first load', async () => {
    const rig = createRig(scripted({ init: () => 'hold' }));
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    expect(rig.runner.status).toBe('loading');
    rig.worker().release();
    await job;
    expect(rig.statuses).toEqual(['idle', 'loading', 'running', 'ready']);
  });

  it('rejects a job that fails unexpectedly and keeps the queue moving', async () => {
    const rig = createRig();
    const broken = { ...TINY_PROBLEM, examples: undefined } as unknown as Problem;
    const failed = rig.runner.run('code', broken, []);
    const after = rig.runner.run('code', TINY_PROBLEM, []);
    await expect(failed).rejects.toBeInstanceOf(RunnerError);
    await expect(failed).rejects.toThrow(/^The code runner failed: /);
    expect((await after).cases).toHaveLength(2);
    expect(rig.runner.status).toBe('ready');
  });

  it('keeps the custom inputs as they were when Run was asked for', async () => {
    const rig = createRig(scripted({ prepare: (payload) => (payload.code === 'first' ? 'hold' : undefined) }));
    await rig.runner.preload();
    const first = rig.runner.run('first', TINY_PROBLEM, []);
    const inputs = ['"one"'];
    const second = rig.runner.run('second', TINY_PROBLEM, inputs);
    inputs.push('"two"');
    await settle();
    rig.worker().release();
    await first;
    expect((await second).cases.map((item) => item.input)).toEqual(['"ab"', '"zz"', '"one"']);
  });

  it('lets every listener hear every status in the order it happened, even when one of them calls back into the runner', async () => {
    let attempts = 0;
    const rig = createRig(scripted({ init: () => { attempts += 1; return attempts === 1 ? { error: 'offline', crashed: true } : 'hold'; } }));
    // Registered first: retries as soon as it hears 'error', while the others have not heard it yet.
    rig.runner.onStatus((status) => { if (status === 'error') void rig.runner.preload(); });
    const heard: string[] = [];
    rig.runner.onStatus((status) => heard.push(status));

    await expect(rig.runner.preload()).rejects.toThrow('Python could not load: offline');
    expect(rig.runner.status).toBe('loading');
    expect(heard).toEqual(['loading', 'error', 'loading']);
    rig.worker().release();
    await settle();
    expect(heard).toEqual(['loading', 'error', 'loading', 'ready']);
  });

  it('gives the reason in lastError exactly while the status is error', async () => {
    let online = true;
    const rig = createRig(scripted({
      init: () => (online ? undefined : { error: 'offline', crashed: true }),
      runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined),
    }));
    const seen: Array<[string, string | null]> = [];
    rig.runner.onStatus((status) => seen.push([status, rig.runner.lastError]));
    expect(rig.runner.lastError).toBeNull();

    await rig.runner.preload();
    online = false;
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    rig.clock.advance(TEST_LIMITS.caseTimeoutMs);
    await job;
    expect(rig.runner.lastError).toBe('Python could not load: offline');
    online = true;
    await rig.runner.preload();

    expect(seen).toEqual([
      ['loading', null],
      ['ready', null],
      ['running', null],
      ['error', 'Python could not load: offline'],
      ['loading', null],
      ['ready', null],
    ]);
  });

  it('leads with what to do when it knows the device is offline, and keeps the technical reason last', async () => {
    const rig = createRig(scripted({ init: () => ({ error: 'Failed to fetch dynamically imported module', crashed: true }) }), undefined, { online: () => false });
    await expect(rig.runner.preload()).rejects.toThrow('Python could not load while this device is offline.');
    expect(rig.runner.lastError).toBe(
      'Python could not load while this device is offline. Connect to the internet, then try again. '
      + '(Python could not load: Failed to fetch dynamically imported module)',
    );
    // A browser that cannot fetch the worker script gives no text at all.
    const silent = createRig(scripted({ init: () => 'die' }), undefined, { online: () => false });
    await expect(silent.runner.preload()).rejects.toThrow('Connect to the internet, then try again. (The Python worker failed to start: worker exploded)');
  });

  it('stops notifying after unsubscribe', async () => {
    const rig = createRig();
    const seen: string[] = [];
    const stop = rig.runner.onStatus((status) => seen.push(status));
    await rig.runner.preload();
    stop();
    await rig.runner.run('code', TINY_PROBLEM, []);
    expect(seen).toEqual(['loading', 'ready']);
  });
});

describe('dispose', () => {
  it('terminates the worker, rejects running and queued jobs, and goes idle', async () => {
    const rig = createRig(scripted({ runCase: () => 'hang' }));
    await rig.runner.preload();
    const running = rig.runner.run('code', TINY_PROBLEM, []);
    const queued = rig.runner.judge('code', TINY_PROBLEM);
    await settle();

    rig.runner.dispose();
    expect(rig.runner.status).toBe('idle');
    expect(rig.worker().terminated).toBe(true);

    await expect(running).rejects.toThrow(DISPOSED_MESSAGE);
    await expect(running).rejects.toBeInstanceOf(RunnerError);
    await expect(queued).rejects.toThrow(DISPOSED_MESSAGE);

    // Nothing restarted behind the caller's back, and no timer is left armed.
    await settle();
    expect(rig.workers).toHaveLength(1);
    expect(rig.clock.pending()).toBe(0);
    expect(rig.runner.status).toBe('idle');
  });

  it('reports the shutdown when dispose lands just as a job starts', async () => {
    const rig = createRig();
    await rig.runner.preload();
    // The listener runs synchronously as the job starts, before its first request is posted.
    const stop = rig.runner.onStatus((status) => { if (status === 'running') queueMicrotask(() => rig.runner.dispose()); });
    await expect(rig.runner.run('code', TINY_PROBLEM, [])).rejects.toThrow(DISPOSED_MESSAGE);
    stop();
    expect(rig.runner.status).toBe('idle');
    expect(rig.ops()).toEqual(['init']);
  });

  it('rejects a preload that was still loading', async () => {
    const rig = createRig(scripted({ init: () => 'hang' }));
    const loading = rig.runner.preload();
    rig.runner.dispose();
    await expect(loading).rejects.toThrow(DISPOSED_MESSAGE);
    expect(rig.runner.status).toBe('idle');
    expect(rig.clock.pending()).toBe(0);
  });

  it('can be used again afterwards', async () => {
    const rig = createRig();
    await rig.runner.preload();
    rig.runner.dispose();
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases).toHaveLength(2);
    expect(rig.workers).toHaveLength(2);
    expect(rig.workers[0]?.terminated).toBe(true);
    expect(rig.runner.status).toBe('ready');
  });

  it('is harmless on a runner that never started', () => {
    const rig = createRig();
    rig.runner.dispose();
    rig.runner.dispose();
    expect(rig.runner.status).toBe('idle');
    expect(rig.workers).toHaveLength(0);
    expect(rig.statuses).toEqual(['idle']);
  });
});
