// Real Pyodide, real runaway code. A timeout is wall-clock time by nature, so these tests use
// short limits, and each has its own runner so they can wait side by side instead of in a row.

import { describe, expect, it, vi } from 'vitest';
import problemJson from '@/content/problems/longest-substring-without-repeating.json';
import type { Problem, RunnerStatus } from '@/contracts';
import type { RunnerClient } from './client';
import { CODE_BRUTE, CODE_FULL, CODE_HANGS_ALWAYS, CODE_HANGS_ON_ABBA } from './fixtures/solutions';
import { createNodeRunner } from './node';

const problem = problemJson as unknown as Problem;
const tests = problem.hidden.tests;
const largeIndex = tests.findIndex((test) => test.kind === 'large');
const abbaIndex = tests.findIndex((test) => JSON.stringify(test.args) === '["abba"]');

const CASE_MS = 1200;
const LARGE_MS = 2500;

async function withRunner(body: (runner: RunnerClient) => Promise<void>, spare = false): Promise<void> {
  const runner = createNodeRunner({ limits: { caseTimeoutMs: CASE_MS, largeTimeoutMs: LARGE_MS }, spare });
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
    expect(result).toMatchObject({ passed: 13, total: 13, allPassed: true, tooSlow: true, shortestFail: null });
  }));

  it('reports an endless loop on one ordinary test as a timeout and carries on', () => withRunner(async (runner) => {
    await runner.preload();
    const statuses: RunnerStatus[] = [];
    runner.onStatus((status) => statuses.push(status));
    const result = await runner.judge(CODE_HANGS_ON_ABBA, problem);
    expect(result.fatal).toBeNull();
    expect(result.tests[abbaIndex]).toMatchObject({ ok: false, got: null, expected: '2', error: 'Timed out after 1.2 s', ms: CASE_MS });
    expect(result.tests[abbaIndex]?.label).toContain('abba');
    expect(result.passed).toBe(12);
    expect(result.allPassed).toBe(false);
    expect(result.tooSlow).toBe(false);
    expect(result.shortestFail?.index).toBe(abbaIndex);
    // Every later test still ran, on the fresh worker.
    expect(result.tests.slice(abbaIndex + 1).every((test) => test.ok)).toBe(true);
    // Replacing the worker in the middle of a job does not flicker the status.
    expect(statuses).toEqual(['running', 'ready']);

    // The runner still works afterwards.
    const after = await runner.run(CODE_FULL, problem, ['"abba"']);
    expect(after.cases.map((item) => item.output)).toEqual(['4', '1', '2']);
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
    expect(result.cases.map((item) => item.input)).toEqual(['"abcbde"', '"zzzz"', '"a"', '"b"']);

    const after = await runner.judge(CODE_FULL, problem);
    expect(after).toMatchObject({ passed: 13, allPassed: true, tooSlow: false });
  }));

  it('reports code that never finishes loading', () => withRunner(async (runner) => {
    const result = await runner.run('while True:\n    pass\n', problem, []);
    expect(result.cases).toEqual([]);
    expect(result.timedOut).toBe(true);
    expect(result.fatal).toContain('did not finish loading within 1.2 s');
    const after = await runner.run(CODE_FULL, problem, []);
    expect(after.cases.every((item) => item.ok)).toBe(true);
  }));

  it('says the recursion is too deep when recursion through @lru_cache takes the interpreter down, and carries on', () => withRunner(async (runner) => {
    // Far deeper than the few hundred levels the browser's stack allows through C code, so the
    // interpreter dies here as it would in Chrome (node.ts gives the thread a browser-sized stack).
    const deep = [
      'from functools import lru_cache',
      'def length_of_longest_substring(s):',
      '    @lru_cache(None)',
      '    def depth(k):',
      '        return 0 if k == 0 else 1 + depth(k - 1)',
      '    return depth(5000) if s == "zzzz" else 4',
    ].join('\n');
    const result = await runner.run(deep, problem, ['"x"']);
    expect(result.fatal).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.cases[0]).toMatchObject({ output: '4', error: null });
    expect(result.cases[1]).toMatchObject({ output: null, ok: false });
    expect(result.cases[1]?.error).toMatch(/^RecursionError: the recursion is too deep for Python in the browser/);
    // The case after the crash ran on a fresh interpreter.
    expect(result.cases[2]).toMatchObject({ output: '4', error: null });
    expect(runner.status).toBe('ready');
    const after = await runner.judge(CODE_FULL, problem);
    expect(after).toMatchObject({ passed: 13, allPassed: true });
  }));

  it('with a spare worker, puts it in place of a killed one without loading Python again', () => withRunner(async (runner) => {
    await runner.preload();
    await vi.waitFor(() => expect(runner.spare).toBe('ready'), { timeout: 20_000, interval: 50 });
    const statuses: RunnerStatus[] = [];
    runner.onStatus((status) => statuses.push(status));

    const result = await runner.run(CODE_HANGS_ON_ABBA, problem, ['"abba"', '"xyz"']);
    expect(result.cases.map((item) => item.error)).toEqual([null, null, 'Timed out after 1.2 s', null]);
    expect(result.cases[3]?.output).toBe('3');
    // The case after the kill ran on the old spare, which had Python already: the spare slot is
    // empty again, its successor still loading (a load takes far longer than the cases that were left).
    expect(runner.spare).toBe('loading');
    expect(statuses).toEqual(['running', 'ready']);
    await vi.waitFor(() => expect(runner.spare).toBe('ready'), { timeout: 20_000, interval: 50 });
    expect((await runner.run(CODE_FULL, problem, [])).cases.map((item) => item.ok)).toEqual([true, true]);
  }, true));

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
