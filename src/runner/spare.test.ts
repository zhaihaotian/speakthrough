// The spare worker: a second, idle interpreter that takes over the moment the watchdog kills the
// active one. Fake workers and a manual clock; `rig.workers` lists them in the order they were
// created, so workers[0] is the first active one and workers[1] the first spare.

import { describe, expect, it } from 'vitest';
import { FakeWorker, TEST_LIMITS, TINY_PROBLEM, createRig, scripted, settle } from './fixtures/fakes';
import type { Rig, Script } from './fixtures/fakes';
import { SPARE_RETRY_MAX_MS, SPARE_RETRY_MS } from './link';

const CASE = TEST_LIMITS.caseTimeoutMs;
const HANG_ON_AB: Script = scripted({ runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined) });

function spareRig(script: Script = scripted()): Rig {
  return createRig(script, undefined, { spare: true });
}

/** The n-th `init` (1-based, across all workers) is answered by `reply`; the others load fine. */
function inits(replyFor: (nth: number) => ReturnType<Script> | undefined, rest: Parameters<typeof scripted>[0] = {}): Script {
  let count = 0;
  return scripted({ ...rest, init: () => { count += 1; return replyFor(count); } });
}

const OFFLINE = { error: 'Failed to fetch', crashed: true } as const;

async function ready(rig: Rig): Promise<void> {
  await rig.runner.preload();
  await settle();
}

function alive(rig: Rig): FakeWorker[] {
  return rig.workers.filter((worker) => !worker.terminated);
}

describe('spare worker', () => {
  it('is off unless asked for', async () => {
    const rig = createRig();
    await ready(rig);
    expect(rig.runner.spare).toBe('off');
    expect(rig.workers).toHaveLength(1);
  });

  it('starts once the active worker is ready, without showing in the status, and never a second one', async () => {
    const rig = spareRig(inits((nth) => (nth === 2 ? 'hold' : undefined)));
    expect(rig.runner.spare).toBe('none');
    const loading = rig.runner.preload();
    // Not while the first worker is still loading: the two would only compete for the download.
    expect(rig.workers).toHaveLength(1);
    await loading;
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect(rig.runner.spare).toBe('loading');
    expect(rig.runner.status).toBe('ready');

    rig.workers[1]?.release();
    await settle();
    expect(rig.runner.spare).toBe('ready');

    await rig.runner.run('code', TINY_PROBLEM, ['1']);
    await rig.runner.judge('code', TINY_PROBLEM);
    await rig.runner.preload();
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect(rig.workers[1]?.ops).toEqual(['init']);
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready', 'running', 'ready']);
    expect(rig.clock.pending()).toBe(0);
  });

  it('takes over at once when the watchdog kills the active worker, and a new spare starts loading', async () => {
    const rig = spareRig(HANG_ON_AB);
    await ready(rig);
    const job = rig.runner.run('code', TINY_PROBLEM, ['"q"']);
    await settle();
    expect(rig.workers[0]?.ops).toEqual(['init', 'prepare', 'runCase']);

    rig.clock.advance(CASE);
    // In the same turn as the kill: the spare is the active worker and its successor is on the way.
    expect(rig.workers[0]?.terminated).toBe(true);
    expect(rig.workers).toHaveLength(3);
    expect(rig.runner.spare).toBe('loading');

    const result = await job;
    await settle();
    expect(result.timedOut).toBe(true);
    expect(result.cases.map((item) => item.error)).toEqual(['Timed out after 4 s', null, null]);
    // The old spare was already loaded: it only needed the code again. No second `init`.
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase', 'runCase']);
    expect(rig.workers[2]?.ops).toEqual(['init']);
    expect(rig.runner.spare).toBe('ready');
    // No 'loading' anywhere after the first load.
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready']);
    expect(alive(rig)).toHaveLength(2);
    expect(rig.clock.pending()).toBe(0);
  });

  it('survives one kill with no network, then says why Python is gone after a second one', async () => {
    // Two workers loaded while online; every later load fails.
    const rig = spareRig(inits((nth) => (nth > 2 ? OFFLINE : undefined), { runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined) }));
    await ready(rig);
    expect(rig.runner.spare).toBe('ready');

    const first = rig.runner.run('code', TINY_PROBLEM, ['"q"']);
    await settle();
    rig.clock.advance(CASE);
    const result = await first;
    await settle();
    expect(result.cases.map((item) => item.error)).toEqual(['Timed out after 4 s', null, null]);
    expect(rig.runner.status).toBe('ready');
    expect(rig.runner.lastError).toBeNull();
    // The replacement spare could not load; it will be tried again later.
    expect(rig.runner.spare).toBe('none');
    expect(alive(rig)).toHaveLength(1);
    expect(rig.clock.pending()).toBe(1);

    const second = rig.runner.run('code', TINY_PROBLEM, ['"q"']);
    await settle();
    rig.clock.advance(CASE);
    const lost = await second;
    expect(lost.cases.map((item) => item.error)).toEqual([
      'Timed out after 4 s',
      'Not run: Python could not load: Failed to fetch',
      'Not run: Python could not load: Failed to fetch',
    ]);
    expect(rig.runner.status).toBe('error');
    expect(rig.runner.lastError).toBe('Python could not load: Failed to fetch');
    expect(alive(rig)).toHaveLength(0);
  });

  it('tries a failed spare again later, waiting longer each time, until one loads', async () => {
    const rig = spareRig(inits((nth) => (nth === 2 || nth === 3 ? OFFLINE : undefined)));
    await ready(rig);
    expect(rig.workers).toHaveLength(2);
    expect(rig.workers[1]?.terminated).toBe(true);
    expect(rig.runner.spare).toBe('none');
    // The active worker is not touched by any of this.
    expect(rig.runner.status).toBe('ready');
    expect(rig.runner.lastError).toBeNull();

    rig.clock.advance(SPARE_RETRY_MS - 1);
    expect(rig.workers).toHaveLength(2);
    rig.clock.advance(1);
    expect(rig.workers).toHaveLength(3);
    await settle();
    expect(rig.workers[2]?.terminated).toBe(true);

    rig.clock.advance(SPARE_RETRY_MS * 2 - 1);
    expect(rig.workers).toHaveLength(3);
    rig.clock.advance(1);
    expect(rig.workers).toHaveLength(4);
    await settle();
    expect(rig.runner.spare).toBe('ready');
    expect(rig.clock.pending()).toBe(0);
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready']);

    // Nothing more is started once a spare is there.
    rig.clock.advance(SPARE_RETRY_MAX_MS * 4);
    await settle();
    expect(rig.workers).toHaveLength(4);
  });

  it('never waits longer than the maximum between two tries', async () => {
    const rig = spareRig(inits((nth) => (nth > 1 ? OFFLINE : undefined)));
    await ready(rig);
    // Second by second, noting when a new worker is tried.
    const triedAtSec: number[] = [];
    let known = rig.workers.length;
    for (let sec = 1; sec <= 400; sec += 1) {
      rig.clock.advance(1000);
      if (rig.workers.length > known) triedAtSec.push(sec);
      known = rig.workers.length;
      await settle();
    }
    // Waits of 3, 6, 12, 24 and 48 s, then one try a minute.
    expect(triedAtSec).toEqual([3, 9, 21, 45, 93, 153, 213, 273, 333, 393]);
    expect(alive(rig)).toHaveLength(1);
    expect(rig.clock.pending()).toBe(1);
    expect(rig.runner.status).toBe('ready');
  });

  it('gives up on a spare that never finishes loading and tries again', async () => {
    const rig = spareRig(inits((nth) => (nth === 2 ? 'hang' : undefined)));
    await ready(rig);
    expect(rig.runner.spare).toBe('loading');
    rig.clock.advance(TEST_LIMITS.initTimeoutMs);
    await settle();
    expect(rig.workers[1]?.terminated).toBe(true);
    expect(rig.runner.spare).toBe('none');
    expect(rig.runner.status).toBe('ready');
    rig.clock.advance(SPARE_RETRY_MS);
    await settle();
    expect(rig.runner.spare).toBe('ready');
  });

  it('promotes a spare that is still loading instead of starting a third worker', async () => {
    const rig = spareRig(inits((nth) => (nth === 2 ? 'hold' : undefined), { runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined) }));
    await ready(rig);
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    rig.clock.advance(CASE);
    await settle();
    // The job waits for the worker that is already on its way.
    expect(rig.workers).toHaveLength(2);
    expect(rig.runner.spare).toBe('none');
    expect(rig.runner.status).toBe('running');

    // However long that load takes, it is not charged to the next case.
    rig.clock.advance(CASE * 5);
    rig.workers[1]?.release();
    const result = await job;
    await settle();
    expect(result.cases.map((item) => item.ok)).toEqual([false, true]);
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase']);
    // Only now, with the active worker ready again, is the next spare started.
    expect(rig.workers).toHaveLength(3);
    expect(rig.runner.spare).toBe('ready');
  });

  it('takes two kills in one job with no reload and never keeps more than one spare', async () => {
    const rig = spareRig(scripted({ runCase: () => 'hang' }));
    await ready(rig);
    const job = rig.runner.run('code', TINY_PROBLEM, ['"q"']);
    await settle();
    rig.clock.advance(CASE);
    // The promoted spare gets the code and the next case; its successor loads meanwhile.
    await settle();
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase']);
    expect(rig.runner.spare).toBe('ready');
    rig.clock.advance(CASE);
    const result = await job;
    await settle();

    expect(result.cases.map((item) => item.error)).toEqual([
      'Timed out after 4 s', 'Timed out after 4 s', 'Not run: two cases did not finish, so the rest were skipped.',
    ]);
    // Two killed, one active (the second spare, promoted), one new spare: never a third live one.
    expect(rig.workers.map((worker) => worker.terminated)).toEqual([true, true, false, false]);
    expect(rig.workers[2]?.ops).toEqual(['init']);
    expect(rig.runner.spare).toBe('ready');
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready']);
    expect(rig.clock.pending()).toBe(0);
  });

  it('replaces a worker whose interpreter died on a case with the spare', async () => {
    const rig = spareRig(scripted({
      runCase: (payload) => (payload.input === '"ab"' ? { error: 'RuntimeError: memory access out of bounds', crashed: true } : undefined),
    }));
    await ready(rig);
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases[0]?.error).toBe('Python stopped while running this input: RuntimeError: memory access out of bounds');
    expect(result.cases[1]).toMatchObject({ ok: true });
    expect(rig.workers[0]?.terminated).toBe(true);
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase']);
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready']);
  });

  it('stays ready when the idle active worker dies, and waits before loading the next spare', async () => {
    const rig = spareRig();
    await ready(rig);
    rig.workers[0]?.onerror?.({ message: 'out of memory' });
    expect(rig.runner.status).toBe('ready');
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready']);
    // Workers that die on their own must not be replaced as fast as they die.
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect(rig.runner.spare).toBe('none');

    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases).toHaveLength(2);
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase', 'runCase']);

    rig.clock.advance(SPARE_RETRY_MS);
    await settle();
    expect(rig.workers).toHaveLength(3);
    expect(rig.runner.spare).toBe('ready');
  });

  it('replaces a spare that dies while it waits, after a pause', async () => {
    const rig = spareRig();
    await ready(rig);
    rig.workers[1]?.onerror?.({ message: 'out of memory' });
    expect(rig.runner.spare).toBe('none');
    expect(rig.runner.status).toBe('ready');
    expect(rig.workers[1]?.terminated).toBe(true);
    await settle();
    expect(rig.workers).toHaveLength(2);
    rig.clock.advance(SPARE_RETRY_MS);
    await settle();
    expect(rig.workers).toHaveLength(3);
    expect(rig.runner.spare).toBe('ready');
    // The active worker never noticed.
    expect(rig.workers[0]?.terminated).toBe(false);
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready']);
  });

  it('keeps working when the spare cannot even be constructed', async () => {
    const made: FakeWorker[] = [];
    let calls = 0;
    const rig = createRig(scripted(), () => {
      calls += 1;
      if (calls === 2) throw new Error('too many workers');
      const worker = new FakeWorker(scripted());
      made.push(worker);
      return worker;
    }, { spare: true });
    await ready(rig);
    expect(rig.runner.status).toBe('ready');
    expect(rig.runner.lastError).toBeNull();
    expect(rig.runner.spare).toBe('none');
    expect((await rig.runner.run('code', TINY_PROBLEM, [])).cases).toHaveLength(2);
    rig.clock.advance(SPARE_RETRY_MS);
    await settle();
    expect(made).toHaveLength(2);
    expect(rig.runner.spare).toBe('ready');
  });

  it('does not start a spare when Python never loaded', async () => {
    const rig = spareRig(inits(() => OFFLINE));
    await expect(rig.runner.preload()).rejects.toThrow('Python could not load: Failed to fetch');
    await settle();
    expect(rig.workers).toHaveLength(1);
    expect(rig.runner.spare).toBe('none');
    expect(rig.clock.pending()).toBe(0);
  });
});

describe('spare worker and dispose', () => {
  it('terminates both workers and stops retrying', async () => {
    const rig = spareRig();
    await ready(rig);
    rig.runner.dispose();
    expect(rig.workers.map((worker) => worker.terminated)).toEqual([true, true]);
    expect(rig.runner.spare).toBe('none');
    expect(rig.runner.status).toBe('idle');
    rig.clock.advance(SPARE_RETRY_MAX_MS * 2);
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect(rig.clock.pending()).toBe(0);
  });

  it('cancels a spare that is still loading and a retry that is still waiting', async () => {
    const loadingSpare = spareRig(inits((nth) => (nth === 2 ? 'hang' : undefined)));
    await ready(loadingSpare);
    expect(loadingSpare.clock.pending()).toBe(1);
    loadingSpare.runner.dispose();
    expect(loadingSpare.workers[1]?.terminated).toBe(true);
    expect(loadingSpare.clock.pending()).toBe(0);

    const waiting = spareRig(inits((nth) => (nth === 2 ? OFFLINE : undefined)));
    await ready(waiting);
    expect(waiting.clock.pending()).toBe(1);
    waiting.runner.dispose();
    expect(waiting.clock.pending()).toBe(0);
    waiting.clock.advance(SPARE_RETRY_MAX_MS);
    await settle();
    expect(waiting.workers).toHaveLength(2);
  });

  it('does not bring a spare up after a dispose that lands while a job is being killed', async () => {
    const rig = spareRig(HANG_ON_AB);
    await ready(rig);
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    rig.runner.dispose();
    await expect(job).rejects.toThrow('The code runner was shut down.');
    rig.clock.advance(CASE * 10);
    await settle();
    expect(alive(rig)).toHaveLength(0);
    expect(rig.workers).toHaveLength(2);
    expect(rig.clock.pending()).toBe(0);
  });

  it('starts over with a fresh pair when used again', async () => {
    const rig = spareRig();
    await ready(rig);
    rig.runner.dispose();
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    expect(result.cases).toHaveLength(2);
    expect(rig.workers).toHaveLength(4);
    expect(alive(rig)).toHaveLength(2);
    expect(rig.runner.spare).toBe('ready');
  });
});
