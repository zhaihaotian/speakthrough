// v0.3 runner.check with fake workers: where the check runs (active worker, idle spare, or its
// place in the queue), that it never loads Python or shows in the status, and how it fails.
// The real ast.parse results are in node.check.test.ts.

import { describe, expect, it } from 'vitest';
import { SPARE_RETRY_MS } from './link';
import { RunnerError } from './protocol';
import { TEST_LIMITS, TINY_PROBLEM, createRig, scripted, settle } from './fixtures/fakes';
import type { Rig } from './fixtures/fakes';

const NO_COLON = { ok: false, line: 11, message: "expected ':'" };

async function ready(rig: Rig): Promise<void> {
  await rig.runner.preload();
  await settle();
}

describe('runner.check (fake workers)', () => {
  it('A26 (runner part): idle: answers from the active worker and leaves the status alone', async () => {
    const rig = createRig(scripted({ check: (payload) => (payload.code.includes('no colon') ? { result: NO_COLON } : undefined) }));
    await ready(rig);
    const before = [...rig.statuses];
    await expect(rig.runner.check('x = 1\n')).resolves.toEqual({ ok: true, line: null, message: null });
    await expect(rig.runner.check('no colon')).resolves.toEqual(NO_COLON);
    expect(rig.statuses).toEqual(before);
    expect(rig.runner.status).toBe('ready');
    expect(rig.worker().requests.filter((r) => r.op === 'check').map((r) => r.payload)).toEqual([{ code: 'x = 1\n' }, { code: 'no colon' }]);
  });

  it('A26 (runner part): rejects at once when Python is not loaded, without loading it', async () => {
    const rig = createRig();
    await expect(rig.runner.check('x = 1')).rejects.toBeInstanceOf(RunnerError);
    expect(rig.workers).toHaveLength(0);
    expect(rig.runner.status).toBe('idle');
  });

  it('A26 (runner part): rejects when Python failed to load, with the reason', async () => {
    const rig = createRig(scripted({ init: () => ({ error: 'Failed to fetch', crashed: true }) }));
    await rig.runner.preload().catch(() => {});
    await settle();
    await expect(rig.runner.check('x = 1')).rejects.toThrow(/Failed to fetch/);
  });

  it('A26 (runner part): while the judge runs, the idle spare answers at once', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.index === 0 ? 'hold' : undefined) }), undefined, { spare: true });
    await ready(rig);
    expect(rig.runner.spare).toBe('ready');
    const [active, spare] = rig.workers;
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    expect(rig.runner.status).toBe('running');
    await expect(rig.runner.check('x = 1')).resolves.toEqual({ ok: true, line: null, message: null });
    expect(spare?.ops).toContain('check');
    expect(active?.ops).not.toContain('check');
    active?.release();
    await expect(judging).resolves.toMatchObject({ total: 4 });
  });

  it('A26 (runner part): while the judge runs with no spare, the check waits its turn and is right', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.index === 0 ? 'hold' : undefined) }));
    await ready(rig);
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    let answer: unknown = null;
    const checking = rig.runner.check('x = 1').then((value) => { answer = value; });
    await settle();
    expect(answer).toBeNull();
    expect(rig.worker().ops).not.toContain('check');
    rig.worker().release();
    await judging;
    await checking;
    expect(answer).toEqual({ ok: true, line: null, message: null });
    // After the judge, before anything queued later.
    const ops = rig.worker().ops;
    expect(ops.lastIndexOf('judgeTest')).toBeLessThan(ops.indexOf('check'));
  });

  it('A26 (runner part): a spare that is still loading is not waited for', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      init: () => { inits += 1; return inits === 2 ? 'hold' : undefined; },
      judgeTest: (payload) => (payload.index === 0 ? 'hold' : undefined),
    }), undefined, { spare: true });
    await ready(rig);
    expect(rig.runner.spare).toBe('loading');
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    const checking = rig.runner.check('x = 1');
    rig.workers[0]?.release();
    await judging;
    await expect(checking).resolves.toEqual({ ok: true, line: null, message: null });
    expect(rig.workers[0]?.ops).toContain('check');
  });

  it('A26 (runner part): after dispose() it rejects, also when it was queued', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.index === 0 ? 'hold' : undefined) }));
    await ready(rig);
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    const queued = rig.runner.check('x = 1');
    rig.runner.dispose();
    await expect(queued).rejects.toBeInstanceOf(RunnerError);
    await expect(judging).rejects.toBeInstanceOf(RunnerError);
    await expect(rig.runner.check('x = 1')).rejects.toBeInstanceOf(RunnerError);
  });

  it('A26 (runner part): a check that never answers rejects after the case limit; the next one works', async () => {
    let hang = true;
    const rig = createRig(scripted({ check: () => (hang ? 'hang' : undefined) }));
    await ready(rig);
    const stuck = rig.runner.check('x = 1');
    await settle();
    hang = false;
    rig.clock.advance(TEST_LIMITS.caseTimeoutMs);
    await expect(stuck).rejects.toBeInstanceOf(RunnerError);
    await settle();
    await rig.runner.preload();
    await expect(rig.runner.check('x = 1')).resolves.toMatchObject({ ok: true });
  });
  it('A26 (runner part): idle with a ready spare, a hung check costs the spare, never the active worker', async () => {
    let hang = true;
    const rig = createRig(scripted({ check: () => (hang ? 'hang' : undefined) }), undefined, { spare: true });
    await ready(rig);
    expect(rig.runner.spare).toBe('ready');
    const [active, spare] = rig.workers;
    const before = [...rig.statuses];
    const stuck = rig.runner.check('x = 1');
    await settle();
    expect(spare?.ops).toContain('check');
    expect(active?.ops).not.toContain('check');
    hang = false;
    rig.clock.advance(TEST_LIMITS.caseTimeoutMs);
    await expect(stuck).rejects.toBeInstanceOf(RunnerError);
    await settle();
    expect(active?.terminated).toBe(false);
    expect(spare?.terminated).toBe(true);
    expect(rig.runner.status).toBe('ready');
    expect(rig.statuses).toEqual(before);
    // The spare comes back in the background (after the retry wait at most), and checks work again.
    rig.clock.advance(SPARE_RETRY_MS);
    await settle();
    expect(rig.runner.spare).toBe('ready');
    await expect(rig.runner.check('x = 1')).resolves.toMatchObject({ ok: true });
  });

  it('A26 (runner part): a check that hangs on the spare during the judge rejects; the judge is unaffected', async () => {
    const rig = createRig(scripted({
      check: () => 'hang',
      judgeTest: (payload) => (payload.index === 0 ? 'hold' : undefined),
    }), undefined, { spare: true });
    await ready(rig);
    const [active, spare] = rig.workers;
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    const stuck = rig.runner.check('x = 1');
    await settle();
    // The judge test is answered before any limit passes; then the check's limit runs out.
    active?.release();
    await expect(judging).resolves.toMatchObject({ total: 4, passed: 4 });
    rig.clock.advance(TEST_LIMITS.caseTimeoutMs);
    await expect(stuck).rejects.toBeInstanceOf(RunnerError);
    await settle();
    expect(spare?.terminated).toBe(true);
    expect(active?.terminated).toBe(false);
    expect(rig.runner.status).toBe('ready');
  });

  it('A26 (runner part): the spare is promoted by a judge timeout while a check is on it: both still answer', async () => {
    const rig = createRig(scripted({
      check: () => 'hold',
      judgeTest: (payload, worker) => (payload.index === 0 && worker === rigWorkers[0] ? 'hang' : undefined),
    }), undefined, { spare: true });
    const rigWorkers = rig.workers;
    await ready(rig);
    const [active, spare] = rig.workers;
    const judging = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    // The check starts 1 ms after the judge test, so only the judge test is past its limit below.
    rig.clock.advance(1);
    const checking = rig.runner.check('x = 1');
    await settle();
    expect(spare?.ops).toContain('check');
    rig.clock.advance(TEST_LIMITS.caseTimeoutMs - 1);
    await settle();
    expect(active?.terminated).toBe(true);
    spare?.release();
    await expect(checking).resolves.toEqual({ ok: true, line: null, message: null });
    const result = await judging;
    expect(result.tests[0]).toMatchObject({ ok: false, error: expect.stringMatching(/^Timed out after /) });
    expect(result.tests.slice(1).every((test) => test.ok)).toBe(true);
    expect(spare?.ops).toContain('judgeTest');
  });

  it('A26 (runner part): while Run is busy, the idle spare answers too', async () => {
    let held = false;
    const rig = createRig(scripted({ runCase: () => (held ? undefined : (held = true, 'hold')) }), undefined, { spare: true });
    await ready(rig);
    const [active, spare] = rig.workers;
    const running = rig.runner.run('code', TINY_PROBLEM, ['1']);
    await settle();
    expect(rig.runner.status).toBe('running');
    await expect(rig.runner.check('x = 1')).resolves.toEqual({ ok: true, line: null, message: null });
    expect(spare?.ops).toContain('check');
    expect(active?.ops).not.toContain('check');
    active?.release();
    await running;
  });
});
