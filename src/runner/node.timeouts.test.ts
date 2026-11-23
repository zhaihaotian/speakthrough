// Real Pyodide, real runaway code. A timeout is wall-clock time by nature, so these tests use
// short limits, and each has its own runner so they can wait side by side instead of in a row.

import { describe, expect, it } from 'vitest';
import problemJson from '@/content/problems/longest-substring-without-repeating.json';
import type { CodeRunner, Problem, RunnerStatus } from '@/contracts';
import { CODE_BRUTE, CODE_FULL, CODE_HANGS_ALWAYS, CODE_HANGS_ON_ABBA } from './fixtures/solutions';
import { createNodeRunner } from './node';

const problem = problemJson as unknown as Problem;
const tests = problem.hidden.tests;
const largeIndex = tests.findIndex((test) => test.kind === 'large');
const abbaIndex = tests.findIndex((test) => JSON.stringify(test.args) === '["abba"]');

const CASE_MS = 1200;
const LARGE_MS = 2500;

async function withRunner(body: (runner: CodeRunner) => Promise<void>): Promise<void> {
  const runner = createNodeRunner({ limits: { caseTimeoutMs: CASE_MS, largeTimeoutMs: LARGE_MS } });
  try {
    await body(runner);
  } finally {
    runner.dispose();
  }
}

describe.concurrent('node runner when code does not come back', () => {
  it('treats a brute force that never finishes the large input as correct but too slow', () => withRunner(async (runner) => {
    const result = await runner.judge(CODE_BRUTE, problem);
    expect(result.fatal).toBeNull();
    const large = result.tests[largeIndex];
    expect(large).toMatchObject({ kind: 'large', ok: true, tooSlow: true, got: null, error: null, expected: '4000', ms: LARGE_MS });
    expect(large?.refMs).toBeGreaterThan(0);
    expect(result.tests.filter((test) => test.kind !== 'large').every((test) => test.ok)).toBe(true);
    expect(result).toMatchObject({ passed: 12, total: 12, allPassed: true, tooSlow: true, shortestFail: null });
  }));

  it('reports an endless loop on one ordinary test as a timeout and carries on', () => withRunner(async (runner) => {
    await runner.preload();
    const statuses: RunnerStatus[] = [];
    runner.onStatus((status) => statuses.push(status));
    const result = await runner.judge(CODE_HANGS_ON_ABBA, problem);
    expect(result.fatal).toBeNull();
    expect(result.tests[abbaIndex]).toMatchObject({ ok: false, got: null, expected: '2', error: 'Timed out after 1.2 s', ms: CASE_MS });
    expect(result.tests[abbaIndex]?.label).toContain('abba');
    expect(result.passed).toBe(11);
    expect(result.allPassed).toBe(false);
    expect(result.tooSlow).toBe(false);
    expect(result.shortestFail?.index).toBe(abbaIndex);
    // Every later test still ran, on the fresh worker.
    expect(result.tests.slice(abbaIndex + 1).every((test) => test.ok)).toBe(true);
    // Replacing the worker in the middle of a job does not flicker the status.
    expect(statuses).toEqual(['running', 'ready']);

    // The runner still works afterwards.
    const after = await runner.run(CODE_FULL, problem, ['"abba"']);
    expect(after.cases.map((item) => item.output)).toEqual(['5', '1', '2']);
  }));

  it('stops a Run after two timeouts, marks the rest as not run, and still works afterwards', () => withRunner(async (runner) => {
    const result = await runner.run(CODE_HANGS_ALWAYS, problem, ['"a"', '"b"']);
    expect(result.fatal).toBeNull();
    expect(result.timedOut).toBe(true);
    expect(result.cases.map((item) => item.error)).toEqual([
      'Timed out after 1.2 s',
      'Timed out after 1.2 s',
      'Not run: two cases did not finish, so the rest were skipped.',
      'Not run: two cases did not finish, so the rest were skipped.',
    ]);
    expect(result.cases.map((item) => item.ok)).toEqual([false, false, null, null]);
    expect(result.cases.map((item) => item.input)).toEqual(['"abcbdea"', '"zzzz"', '"a"', '"b"']);

    const after = await runner.judge(CODE_FULL, problem);
    expect(after).toMatchObject({ passed: 12, allPassed: true, tooSlow: false });
  }));

  it('reports code that never finishes loading', () => withRunner(async (runner) => {
    const result = await runner.run('while True:\n    pass\n', problem, []);
    expect(result.cases).toEqual([]);
    expect(result.timedOut).toBe(true);
    expect(result.fatal).toContain('did not finish loading within 1.2 s');
    const after = await runner.run(CODE_FULL, problem, []);
    expect(after.cases.every((item) => item.ok)).toBe(true);
  }));

  it('can be disposed while Python is busy and used again', () => withRunner(async (runner) => {
    await runner.preload();
    const running = new Promise<void>((resolve) => {
      runner.onStatus((status) => { if (status === 'running') resolve(); });
    });
    const hanging = runner.run(CODE_HANGS_ALWAYS, problem, []);
    await running;
    // Real time on purpose: give Python a moment to get into the endless loop before pulling the plug.
    await new Promise((resolve) => setTimeout(resolve, 300));
    runner.dispose();
    expect(runner.status).toBe('idle');
    await expect(hanging).rejects.toThrow('The code runner was shut down.');

    const result = await runner.run(CODE_FULL, problem, []);
    expect(result.cases.map((item) => item.ok)).toEqual([true, true]);
    expect(runner.status).toBe('ready');
  }));
});
