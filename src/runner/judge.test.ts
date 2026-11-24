// The judge's and the validator's rules (what counts as failed, too slow, shortest failure),
// with a fake worker: the Python side is replaced by scripted answers.

import { describe, expect, it } from 'vitest';
import type { HiddenTest, Problem } from '@/contracts';
import { TEST_LIMITS, TINY_PROBLEM, createRig, passing, scripted, settle } from './fixtures/fakes';
import { RunnerError } from './protocol';

const CASE = TEST_LIMITS.caseTimeoutMs;
const LARGE = TEST_LIMITS.largeTimeoutMs;

function withTests(tests: HiddenTest[]): Problem {
  return { ...TINY_PROBLEM, hidden: { ...TINY_PROBLEM.hidden, tests } };
}

describe('judge', () => {
  it('loads the code with the reference, asks the reference about every test, then runs them in order', async () => {
    const rig = createRig();
    const result = await rig.runner.judge('code', TINY_PROBLEM);

    expect(rig.ops()).toEqual([
      'init', 'prepare',
      'referenceFor', 'referenceFor', 'referenceFor', 'referenceFor',
      'judgeTest', 'judgeTest', 'judgeTest', 'judgeTest',
    ]);
    const requests = rig.worker().requests;
    expect(requests[1]).toMatchObject({
      op: 'prepare',
      payload: { code: 'code', functionName: 'f', reference: TINY_PROBLEM.hidden.referenceSolution },
    });
    expect(requests[7]).toMatchObject({
      op: 'judgeTest',
      payload: { index: 1, kind: 'edge', args: [''], expected: 0, edgeId: 'empty', compare: 'exact' },
    });
    expect(result).toMatchObject({ passed: 4, total: 4, allPassed: true, tooSlow: false, fatal: null, shortestFail: null });
    expect(result.tests.map((test) => [test.index, test.kind, test.label])).toEqual([
      [0, 'example', '"ab"'], [1, 'edge', '""'], [2, 'random', 'xxxxx'], [3, 'large', 'large input'],
    ]);
    expect(result.tests[1]?.edgeId).toBe('empty');
    expect(result.tests[3]?.refMs).toBe(10);
  });

  it('returns a fatal result with no tests when the code does not load', async () => {
    const rig = createRig(scripted({ prepare: () => ({ result: { fatal: 'SyntaxError on line 3: expected \':\'', stdout: '' } }) }));
    const result = await rig.runner.judge('code', TINY_PROBLEM);
    expect(result).toEqual({
      passed: 0, total: 4, allPassed: false, tooSlow: false, fatal: 'SyntaxError on line 3: expected \':\'',
      tests: [], shortestFail: null, totalMs: 0,
    });
    expect(rig.ops()).toEqual(['init', 'prepare']);
  });

  it('counts a large test that never finishes as correct but too slow', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.kind === 'large' ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.judge('code', TINY_PROBLEM);
    await settle();

    // The large test has its own, longer limit.
    rig.clock.advance(CASE);
    await settle();
    expect(rig.workers).toHaveLength(1);
    rig.clock.advance(LARGE - CASE);
    const result = await job;

    expect(result.tests[3]).toEqual({
      index: 3, kind: 'large', label: 'large input', expected: 'E', got: null, ok: true, error: null,
      ms: LARGE, refMs: 10, tooSlow: true, edgeId: null,
    });
    expect(result).toMatchObject({ passed: 4, total: 4, allPassed: true, tooSlow: true, shortestFail: null });
    expect(rig.workers[0]?.terminated).toBe(true);
  });

  it('does not charge the time the reference needs on the large input to the candidate', async () => {
    const rig = createRig(scripted({
      referenceFor: (payload) => (payload.kind === 'large' ? 'hold' : undefined),
      judgeTest: (payload) => (payload.kind === 'large' ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const job = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    // Building the large input and running the reference on it takes 300 ms.
    rig.clock.advance(300);
    rig.worker().release();
    await settle();

    // The judge call repeats that work before the candidate starts, so it gets 300 ms on top.
    rig.clock.advance(LARGE);
    await settle();
    expect(rig.workers[0]?.terminated).toBe(false);
    rig.clock.advance(300);
    const result = await job;
    expect(rig.workers[0]?.terminated).toBe(true);
    expect(result.tests[3]).toMatchObject({ ok: true, tooSlow: true, got: null, ms: LARGE });
  });

  it('counts a timeout on an ordinary test as a failure and still runs the tests after it', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.index === 1 ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;

    expect(result.tests[1]).toEqual({
      index: 1, kind: 'edge', label: '""', expected: 'E', got: null, ok: false, error: 'Timed out after 4 s',
      ms: CASE, refMs: null, tooSlow: false, edgeId: 'empty',
    });
    expect(result.tests.map((test) => test.ok)).toEqual([true, false, true, true]);
    expect(result).toMatchObject({ passed: 3, total: 4, allPassed: false, tooSlow: false });
    expect(result.shortestFail?.index).toBe(1);
    // The fresh worker got the code and the reference again before the remaining tests.
    expect(rig.workers[1]?.ops).toEqual(['init', 'prepare', 'judgeTest', 'judgeTest']);
    expect(rig.workers[1]?.requests[1]).toMatchObject({ payload: { reference: TINY_PROBLEM.hidden.referenceSolution } });
  });

  it('stops after two timeouts and reports the rest as not run, without blaming the code for them', async () => {
    const rig = createRig(scripted({ judgeTest: (payload) => (payload.kind === 'large' ? undefined : 'hang') }));
    await rig.runner.preload();
    const job = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;

    expect(result.tests.map((test) => test.error)).toEqual([
      'Timed out after 4 s',
      'Timed out after 4 s',
      'Not run: two cases did not finish, so the rest were skipped.',
      'Not run: two cases did not finish, so the rest were skipped.',
    ]);
    expect(result.tests.map((test) => test.label)).toEqual(['"ab"', '""', 'xxxxx', 'large input']);
    expect(result).toMatchObject({ passed: 0, total: 4, allPassed: false });
    // '""' is the shortest label among the tests that really failed.
    expect(result.shortestFail?.index).toBe(1);
    expect(rig.ops().filter((op) => op === 'judgeTest')).toHaveLength(2);
  });

  it('decides too slow from the reference time: more than 10x and at least 400 ms', async () => {
    const judgeLarge = async (ms: number, refMs: number, ok = true): Promise<{ tooSlow: boolean; testTooSlow: boolean; allPassed: boolean }> => {
      const rig = createRig(scripted({
        judgeTest: (payload) => (payload.kind === 'large'
          ? { result: { ...passing(payload), ms, refMs, ok, got: ok ? 'E' : 'X' } }
          : undefined),
      }));
      const result = await rig.runner.judge('code', TINY_PROBLEM);
      return { tooSlow: result.tooSlow, testTooSlow: result.tests[3]?.tooSlow ?? false, allPassed: result.allPassed };
    };
    expect(await judgeLarge(500, 10)).toEqual({ tooSlow: true, testTooSlow: true, allPassed: true });
    // Slower than 10x, but too quick to trust the ratio.
    expect(await judgeLarge(399, 10)).toEqual({ tooSlow: false, testTooSlow: false, allPassed: true });
    expect(await judgeLarge(400, 10)).toEqual({ tooSlow: true, testTooSlow: true, allPassed: true });
    // Long, but the reference is long too.
    expect(await judgeLarge(900, 90)).toEqual({ tooSlow: false, testTooSlow: false, allPassed: true });
    expect(await judgeLarge(901, 90)).toEqual({ tooSlow: true, testTooSlow: true, allPassed: true });
    // "Too slow" is only said about an answer that was right.
    expect(await judgeLarge(5000, 10, false)).toEqual({ tooSlow: false, testTooSlow: false, allPassed: false });
  });

  it('uses the reference pass time when the judge call carries none, and keeps refMs for the large test only', async () => {
    const rig = createRig(scripted({
      referenceFor: (payload) => ({ result: { index: payload.index, label: `t${payload.index}`, error: null, expected: 'E', refMs: 20 } }),
      judgeTest: (payload) => ({ result: { ...passing(payload), ms: 450, refMs: payload.kind === 'large' ? null : 7 } }),
    }));
    const result = await rig.runner.judge('code', TINY_PROBLEM);
    expect(result.tests.map((test) => test.refMs)).toEqual([null, null, null, 20]);
    expect(result.tests[3]?.tooSlow).toBe(true);
    // An ordinary test is never "too slow", whatever it took.
    expect(result.tests.slice(0, 3).some((test) => test.tooSlow)).toBe(false);
  });

  it('picks the failing test with the shortest label, the lowest index on a tie, never the large one', async () => {
    const problem = withTests([
      { kind: 'example', args: ['abcdef'], expected: 6, label: '"abcdef"' },
      { kind: 'edge', args: ['abba'], expected: 2, label: '"abba"' },
      { kind: 'edge', args: ['zzzz'], expected: 1, label: '"zzzz"' },
      { kind: 'edge', args: ['q'], expected: 1, label: '"q"' },
      { kind: 'large', argsPy: '["x"]', label: 'L' },
    ]);
    const failing = new Set([0, 1, 2, 4]);
    const rig = createRig(scripted({
      judgeTest: (payload) => (failing.has(payload.index) ? { result: { ...passing(payload), ok: false, got: 'X' } } : undefined),
    }));
    const result = await rig.runner.judge('code', problem);
    expect(result.passed).toBe(1);
    expect(result.shortestFail).toMatchObject({ index: 1, label: '"abba"', got: 'X' });
    expect(result.shortestFail).toBe(result.tests[1]);
  });

  it('has no shortest failure when only the large test fails', async () => {
    const rig = createRig(scripted({
      judgeTest: (payload) => (payload.kind === 'large' ? { result: { ...passing(payload), ok: false, got: 'X' } } : undefined),
    }));
    const result = await rig.runner.judge('code', TINY_PROBLEM);
    expect(result).toMatchObject({ passed: 3, allPassed: false, shortestFail: null, tooSlow: false });
  });

  it('does not offer a broken test as the failing input', async () => {
    const rig = createRig(scripted({
      // Test 0: the harness cannot even build the arguments. Test 1: the reference itself fails.
      referenceFor: (payload) => (payload.index === 0 ? { error: 'SyntaxError: invalid syntax' } : undefined),
      judgeTest: (payload) => {
        if (payload.index === 1) {
          return { result: { ...passing(payload), ok: false, got: null, error: 'Reference solution failed: ZeroDivisionError: division by zero' } };
        }
        return payload.index === 2 ? { result: { ...passing(payload), ok: false, got: 'X' } } : undefined;
      },
    }));
    const result = await rig.runner.judge('code', TINY_PROBLEM);
    expect(result.tests[0]).toMatchObject({
      ok: false, label: '"ab"', expected: '2', error: 'This test could not be set up: SyntaxError: invalid syntax',
    });
    expect(result.tests.map((test) => test.ok)).toEqual([false, false, false, true]);
    expect(result.shortestFail?.index).toBe(2);
    // The unusable test was never sent to the candidate's code.
    expect(rig.ops().filter((op) => op === 'judgeTest')).toHaveLength(3);
  });

  it('reports a reference solution that hangs on a test without blaming the code', async () => {
    const rig = createRig(scripted({ referenceFor: (payload) => (payload.index === 2 ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    const result = await job;
    expect(result.tests[2]).toMatchObject({ ok: false, label: 'xxxxx', error: 'The reference solution timed out after 4 s' });
    expect(result.tests.map((test) => test.ok)).toEqual([true, true, false, true]);
    expect(result.shortestFail).toBeNull();
  });

  it('words a crash of the reference solution as the reference\'s, never as the candidate\'s crash', async () => {
    for (const [message, error] of [
      ['out of memory', 'The reference solution stopped: out of memory'],
      ['Maximum call stack size exceeded', 'The reference solution stopped: stack overflow (the recursion is too deep for Python in the browser)'],
    ] as const) {
      const rig = createRig(scripted({
        referenceFor: (payload) => (payload.index === 1 ? { error: message, crashed: true } : undefined),
      }));
      const result = await rig.runner.judge('code', TINY_PROBLEM);
      expect(result.tests[1]?.error).toBe(error);
      expect(result.shortestFail).toBeNull();
    }
  });

  it('refuses to judge a problem that has no tests, instead of reporting that everything passed', async () => {
    const rig = createRig();
    const judged = rig.runner.judge('code', withTests([]));
    await expect(judged).rejects.toBeInstanceOf(RunnerError);
    await expect(judged).rejects.toThrow('The hidden tests could not run: this problem has no tests.');
    // Nothing was sent to Python, and the runner is fine afterwards.
    expect(rig.workers).toHaveLength(0);
    expect((await rig.runner.judge('code', TINY_PROBLEM)).allPassed).toBe(true);
  });

  it('rejects, rather than blaming the code, when the reference solution does not load', async () => {
    const rig = createRig(scripted({
      prepare: () => ({ result: { fatal: 'Reference solution failed to load: SyntaxError on line 2: invalid syntax', stdout: '' } }),
    }));
    const judged = rig.runner.judge('code', TINY_PROBLEM);
    await expect(judged).rejects.toBeInstanceOf(RunnerError);
    await expect(judged).rejects.toThrow('The hidden tests could not run: Reference solution failed to load');
  });

  it('rejects when the reference solution hangs twice before the code ran a single test', async () => {
    const rig = createRig(scripted({ referenceFor: () => 'hang' }));
    await rig.runner.preload();
    const judged = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    await settle();
    rig.clock.advance(CASE);
    await expect(judged).rejects.toThrow('The hidden tests could not run: the reference solution did not finish on two tests.');
    expect(rig.ops().filter((op) => op === 'judgeTest')).toHaveLength(0);
  });

  it('rejects when Python cannot be started again in the middle of the tests', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      init: () => { inits += 1; return inits === 1 ? undefined : { error: 'offline', crashed: true }; },
      judgeTest: (payload) => (payload.index === 0 ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const judged = rig.runner.judge('code', TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    await expect(judged).rejects.toThrow('The hidden tests could not run: Python could not load: offline');
    expect(rig.runner.status).toBe('error');
  });

  it('fails a test on which the interpreter died and carries on with a fresh worker', async () => {
    const rig = createRig(scripted({
      judgeTest: (payload) => (payload.index === 0 ? { error: 'out of memory', crashed: true } : undefined),
    }));
    const result = await rig.runner.judge('code', TINY_PROBLEM);
    expect(result.tests[0]).toMatchObject({ ok: false, error: 'Python stopped while running this test: out of memory' });
    expect(result.passed).toBe(3);
    expect(result.shortestFail?.index).toBe(0);
    expect(rig.workers).toHaveLength(2);
  });
});

describe('validate', () => {
  it('loads only the reference and collects the tests it fails', async () => {
    const rig = createRig(scripted({
      validateTest: (payload) => (payload.index === 1 || payload.index === 3
        ? { result: { index: payload.index, ok: false, error: 'expected 0, reference returned 1', ms: 1 } }
        : undefined),
    }));
    const result = await rig.runner.validate(TINY_PROBLEM);
    expect(result).toEqual({ ok: false, badTests: [1, 3], error: null });
    expect(rig.ops()).toEqual(['init', 'prepare', 'validateTest', 'validateTest', 'validateTest', 'validateTest']);
    const prepare = rig.worker().requests[1];
    expect(prepare).toMatchObject({ op: 'prepare', payload: { functionName: 'f', reference: TINY_PROBLEM.hidden.referenceSolution } });
    expect(prepare && 'payload' in prepare && 'code' in prepare.payload).toBe(false);
  });

  it('accepts a problem whose reference passes every test', async () => {
    const rig = createRig();
    expect(await rig.runner.validate(TINY_PROBLEM)).toEqual({ ok: true, badTests: [], error: null });
  });

  it('reports a reference that does not load', async () => {
    const rig = createRig(scripted({ prepare: () => ({ result: { fatal: 'Reference solution failed to load: SyntaxError on line 1: invalid syntax', stdout: '' } }) }));
    expect(await rig.runner.validate(TINY_PROBLEM)).toEqual({
      ok: false, badTests: [], error: 'Reference solution failed to load: SyntaxError on line 1: invalid syntax',
    });
  });

  it('answers a problem without tests or without a reference with a message Setup can show, before starting Python', async () => {
    const rig = createRig();
    expect(await rig.runner.validate(withTests([]))).toEqual({
      ok: false, badTests: [], error: 'This problem has no tests, so a solution cannot be checked. Choose another problem or create this one again.',
    });
    const noReference = { ...TINY_PROBLEM, hidden: { ...TINY_PROBLEM.hidden, referenceSolution: '  ' } };
    expect(await rig.runner.validate(noReference)).toEqual({
      ok: false, badTests: [], error: 'This problem has no reference solution, so its tests cannot be checked. Choose another problem or create this one again.',
    });
    expect(rig.workers).toHaveLength(0);
  });

  it('treats problem data that is not even shaped like a problem the same way, without failing', async () => {
    const rig = createRig();
    const noList = { ...TINY_PROBLEM, hidden: { ...TINY_PROBLEM.hidden, tests: undefined } } as unknown as Problem;
    expect((await rig.runner.validate(noList)).error).toContain('This problem has no tests');
    const noNotes = { ...TINY_PROBLEM, hidden: undefined } as unknown as Problem;
    expect((await rig.runner.validate(noNotes)).error).toContain('This problem has no tests');
    const noSolution = { ...TINY_PROBLEM, hidden: { ...TINY_PROBLEM.hidden, referenceSolution: undefined } } as unknown as Problem;
    expect((await rig.runner.validate(noSolution)).error).toContain('This problem has no reference solution');
    expect(rig.workers).toHaveLength(0);
  });

  it('drops a test the reference hangs on and, after two of them, everything that was not checked', async () => {
    const one = createRig(scripted({ validateTest: (payload) => (payload.index === 1 ? 'hang' : undefined) }));
    await one.runner.preload();
    const single = one.runner.validate(TINY_PROBLEM);
    await settle();
    one.clock.advance(CASE);
    expect(await single).toEqual({ ok: false, badTests: [1], error: null });

    const two = createRig(scripted({ validateTest: () => 'hang' }));
    await two.runner.preload();
    const both = two.runner.validate(TINY_PROBLEM);
    await settle();
    two.clock.advance(CASE);
    await settle();
    two.clock.advance(CASE);
    expect(await both).toEqual({
      ok: false, badTests: [0, 1, 2, 3], error: 'Validation stopped early: two cases did not finish, so the rest were skipped.',
    });
  });

  it('rejects when Python cannot be started again, instead of blaming the reference', async () => {
    let inits = 0;
    const rig = createRig(scripted({
      init: () => { inits += 1; return inits === 1 ? undefined : { error: 'offline', crashed: true }; },
      validateTest: (payload) => (payload.index === 0 ? 'hang' : undefined),
    }));
    await rig.runner.preload();
    const job = rig.runner.validate(TINY_PROBLEM);
    await settle();
    rig.clock.advance(CASE);
    await expect(job).rejects.toThrow('The tests could not be checked: Python could not load: offline');
  });

  it('gives the large test the large limit', async () => {
    const rig = createRig(scripted({ validateTest: (payload) => (payload.kind === 'large' ? 'hang' : undefined) }));
    await rig.runner.preload();
    const job = rig.runner.validate(TINY_PROBLEM);
    await settle();
    rig.clock.advance(LARGE - 1);
    await settle();
    expect(rig.workers[0]?.terminated).toBe(false);
    rig.clock.advance(1);
    expect(await job).toEqual({ ok: false, badTests: [3], error: null });
  });
});
