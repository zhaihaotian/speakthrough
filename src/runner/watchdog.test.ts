// The wall-clock watchdog: what happens when Python does not answer, dies, or merely complains.
// Fake worker, manual clock: a "timeout" here is the test moving the clock.

import { describe, expect, it } from 'vitest';
import { TEST_LIMITS, TINY_PROBLEM, createRig, scripted, settle } from './fixtures/fakes';

const CASE = TEST_LIMITS.caseTimeoutMs;

describe('watchdog', () => {
  it('terminates a case that does not answer, starts a fresh worker and carries on', async () => {
    const rig = createRig(scripted({ runCase: (payload) => ('args' in payload && payload.input === '"ab"' ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, ['"q"']);
    await settle();
    expect(rig.ops()).toEqual(['init', 'prepare', 'runCase']);

    rig.clock.advance(CASE - 1);
    await settle();
    expect(rig.workers[0]?.terminated).toBe(false);
    expect(rig.workers).toHaveLength(1);

    rig.clock.advance(1);
    expect(rig.workers[0]?.terminated).toBe(true);
    const result = await job;

    expect(rig.workers).toHaveLength(2);
    // The fresh worker loads Python and the code again, then runs only the cases that are left.
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'runCase', 'runCase']);
    expect(result.timedOut).toBe(true);
    expect(result.fatal).toBeNull();
    expect(result.cases[0]).toEqual({
      input: '"ab"', output: null, expected: '2', ok: false, stdout: '', error: 'Timed out after 4 s', ms: CASE, custom: false,
    });
    expect(result.cases[1]).toMatchObject({ input: '"zz"', ok: true, error: null });
    expect(result.cases[2]).toMatchObject({ input: '"q"', ok: null, custom: true, error: null });
    expect(result.totalMs).toBe(CASE);
    // The job stayed 'running' while the worker was replaced.
    expect(rig.statuses).toEqual(['idle', 'loading', 'ready', 'running', 'ready']);
    expect(rig.clock.pending()).toBe(0);
  });

  it('stops after two timeouts and marks the rest as not run', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      // The third worker (started after the second timeout) takes a while to load.
      init: () => { inits += 1; return inits === 3 ? 'hold' : undefined; },
      runCase: () => 'hang',
    }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, ['1', '2']);
    await settle();
    rig.clock.advance(CASE);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;

    expect(result.timedOut).toBe(true);
    expect(result.cases.map((item) => item.error)).toEqual([
      'Timed out after 4 s',
      'Timed out after 4 s',
      'Not run: two cases did not finish, so the rest were skipped.',
      'Not run: two cases did not finish, so the rest were skipped.',
    ]);
    expect(result.cases.map((item) => item.ok)).toEqual([false, false, null, null]);
    expect(result.cases.map((item) => item.input)).toEqual(['"ab"', '"zz"', '1', '2']);
    // Only two cases ever reached Python.
    expect(rig.ops().filter((op) => op === 'runCase')).toHaveLength(2);

    // The job did not wait for it, but a third worker is already warming up for the next job.
    expect(rig.workers).toHaveLength(3);
    expect(rig.workers.map((worker) => worker.terminated)).toEqual([true, true, false]);
    expect(rig.runner.status).toBe('loading');
    rig.worker().release();
    await settle();
    expect(rig.runner.status).toBe('ready');
    expect(rig.statuses.slice(-3)).toEqual(['running', 'loading', 'ready']);
  });

  it('does not count the time a replacement worker takes to load against the next case', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      init: () => { inits += 1; return inits === 2 ? 'hold' : undefined; },
      runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    rig.clock.advance(CASE);
    await settle();

    // The replacement is still loading; far more than a case limit goes by.
    rig.clock.advance(CASE * 5);
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect(rig.workers[1]?.terminated).toBe(false);

    rig.worker().release();
    const result = await job;
    expect(result.cases.map((item) => item.ok)).toEqual([false, true]);
    expect(rig.workers).toHaveLength(2);
  });

  it('ignores a late answer from a worker it already terminated', async () => {
    const rig = createRig(scripted({ runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    const old = rig.worker();
    const hung = old.requests[old.requests.length - 1];
    rig.clock.advance(CASE);
    old.emit({ id: hung?.id, ok: true, result: { input: 'late', output: '9', expected: '2', ok: true, stdout: '', error: null, ms: 1, custom: false } });
    const result = await job;
    expect(result.cases[0]).toMatchObject({ input: '"ab"', error: 'Timed out after 4 s' });
  });

  it('replaces the worker when the interpreter dies on a case', async () => {
    const rig = createRig(scripted({
      runCase: (payload) => (payload.input === '"ab"' ? { error: 'RuntimeError: memory access out of bounds', crashed: true } : undefined),
    }));
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases[0]).toMatchObject({
      ok: false, output: null, error: 'Python stopped while running this input: RuntimeError: memory access out of bounds',
    });
    expect(result.cases[1]).toMatchObject({ ok: true });
    expect(result.timedOut).toBe(false);
    expect(rig.workers).toHaveLength(2);
    expect(rig.workers[0]?.terminated).toBe(true);
  });

  it('says that the recursion is too deep when the browser stack, not Python, ended it', async () => {
    const overflow = { error: 'Maximum call stack size exceeded', crashed: true } as const;
    const rig = createRig(scripted({
      runCase: (payload) => (payload.input === '"ab"' ? overflow : undefined),
      judgeTest: (payload) => (payload.index === 1 ? overflow : undefined),
    }));
    const ran = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(ran.cases[0]?.error).toMatch(/^RecursionError: the recursion is too deep for Python in the browser/);
    expect(ran.cases[0]?.error).toContain('@lru_cache');
    expect(ran.cases[0]).toMatchObject({ ok: false, output: null });
    expect(ran.cases[1]).toMatchObject({ ok: true });
    expect(ran.timedOut).toBe(false);

    const judged = await rig.runner.judge('code', TINY_PROBLEM);
    expect(judged.tests[1]?.error).toMatch(/^RecursionError: the recursion is too deep/);
    // It is the code's failure, so it is a failing input like any other.
    expect(judged.shortestFail?.index).toBe(1);
    expect(judged.passed).toBe(3);
  });

  it('replaces the worker when it fires an error event during a case', async () => {
    const rig = createRig(scripted({ runCase: (payload) => (payload.input === '"zz"' ? 'die' : undefined) }));
    const result = await rig.runner.run('code', TINY_PROBLEM, ['5']);
    expect(result.cases.map((item) => item.error)).toEqual([null, 'Python stopped while running this input: worker exploded', null]);
    expect(rig.workers).toHaveLength(2);
    expect(rig.runner.status).toBe('ready');
  });

  it('keeps the worker when the harness merely rejects a call', async () => {
    const rig = createRig(scripted({ runCase: (payload) => (payload.input === '"ab"' ? { error: 'ValueError: bad case' } : undefined) }));
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases[0]).toMatchObject({ ok: false, error: 'ValueError: bad case' });
    expect(result.cases[1]).toMatchObject({ ok: true });
    expect(rig.workers).toHaveLength(1);
    expect(rig.ops()).toEqual(['init', 'prepare', 'runCase', 'runCase']);
  });

  it('reports code that never finishes loading as fatal and replaces the worker', async () => {
    const rig = createRig(scripted({ prepare: (payload) => (payload.code === 'loop' ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.run('loop', TINY_PROBLEM, []);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;
    expect(result).toMatchObject({ cases: [], timedOut: true });
    expect(result.fatal).toBe('Your code did not finish loading within 4 s. Is there a loop outside the function that never ends?');
    await settle();
    expect(rig.workers).toHaveLength(2);
    expect((await rig.runner.run('fine', TINY_PROBLEM, [])).cases).toHaveLength(2);
  });

  it('marks the rest as not run when the code cannot be loaded again after a restart', async () => {
    let prepares = 0;
    const rig = createRig(scripted({
      prepare: () => { prepares += 1; return prepares === 2 ? { result: { fatal: 'ImportError: flaky', stdout: '' } } : undefined; },
      runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, []);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;
    expect(result.cases[1]?.error).toBe('Not run: the code could not be loaded again after a restart. ImportError: flaky');
    expect(result.cases[1]?.ok).toBe(false);
  });

  it('keeps what a Run already has when Python cannot be started again', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      init: () => { inits += 1; return inits === 1 ? undefined : { error: 'offline', crashed: true }; },
      runCase: (payload) => (payload.input === '"ab"' ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const job = rig.runner.run('code', TINY_PROBLEM, ['3']);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;
    expect(result.fatal).toBeNull();
    expect(result.timedOut).toBe(true);
    expect(result.cases.map((item) => item.error)).toEqual([
      'Timed out after 4 s',
      'Not run: Python could not load: offline',
      'Not run: Python could not load: offline',
    ]);
    expect(rig.runner.status).toBe('error');
    expect(rig.runner.lastError).toBe('Python could not load: offline');
  });

  it('prepends what the code printed while loading to the first case', async () => {
    const rig = createRig(scripted({ prepare: () => ({ result: { fatal: null, stdout: 'x'.repeat(1990) } }) }));
    const result = await rig.runner.run('code', TINY_PROBLEM, []);
    expect(result.cases[0]?.stdout).toBe('x'.repeat(1990));
    const withOutput = createRig(scripted({
      prepare: () => ({ result: { fatal: null, stdout: 'a'.repeat(1990) } }),
      runCase: (payload) => ({ result: { input: payload.input, output: '1', expected: '1', ok: true, stdout: 'b'.repeat(50), error: null, ms: 1, custom: false } }),
    }));
    const clipped = await withOutput.runner.run('code', TINY_PROBLEM, []);
    expect(clipped.cases[0]?.stdout).toBe('a'.repeat(1990) + 'b'.repeat(10));
    expect(clipped.cases[1]?.stdout).toBe('b'.repeat(50));
  });
});
