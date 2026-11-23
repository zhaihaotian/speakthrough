import { describe, expect, it } from 'vitest';
import { judgeResult, runResult, TEST_PROBLEM } from './testkit/problem';
import {
  approachLabel, firstFailLabel, makeVersion, prettyBigO, reviewLabel, runOk, summarizeJudge,
} from './versions';

describe('versions', () => {
  it('summarises a judge result for the policy', () => {
    expect(summarizeJudge(judgeResult())).toEqual({
      passed: 12, total: 12, allPassed: true, tooSlow: false, error: null, shortestFail: null,
    });
    expect(summarizeJudge(judgeResult({ tooSlow: true }))).toMatchObject({ allPassed: true, tooSlow: true });
    expect(summarizeJudge(judgeResult({ fail: { label: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' } }))).toEqual({
      passed: 11, total: 12, allPassed: false, tooSlow: false, error: null,
      shortestFail: { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' },
    });
    // A test that raised has no return value to quote.
    expect(summarizeJudge(judgeResult({ fail: { label: '""', expected: '0', got: null, error: 'IndexError: string index out of range' } })).shortestFail)
      .toEqual({ input: '""', expected: '0', got: 'an error', edgeId: null });
    expect(summarizeJudge(judgeResult({ fatal: 'SyntaxError: invalid syntax (line 3)' }))).toMatchObject({
      passed: 0, allPassed: false, error: 'SyntaxError: invalid syntax (line 3)', shortestFail: null,
    });
  });

  it('names the first failing case the way the report shows it', () => {
    expect(firstFailLabel(judgeResult())).toBeNull();
    expect(firstFailLabel(judgeResult({ fail: { label: '"abba"', expected: '2', got: '3' } }))).toBe('"abba": expected 2, got 3');
    expect(firstFailLabel(judgeResult({ fail: { label: '""', expected: '0', got: null, error: 'Traceback\n  line 4\nIndexError: boom' } })))
      .toBe('"": IndexError: boom');
    expect(firstFailLabel(judgeResult({ fail: { label: '"x"', expected: '1', got: null } }))).toBe('"x": no result');
    expect(firstFailLabel(judgeResult({ fatal: 'Traceback\nSyntaxError: invalid syntax' }))).toBe('did not run: SyntaxError: invalid syntax');
    // No "shortest" failure reported: fall back to the first failing test in order.
    const odd = judgeResult({ fail: { label: '"q"', expected: '1', got: '2' } });
    expect(firstFailLabel({ ...odd, shortestFail: null })).toBe('"q": expected 1, got 2');
  });

  it('builds a version from a result, or an honest "not tested" one', () => {
    expect(makeVersion({ version: 2, atSec: 930, code: 'x', result: judgeResult({ tooSlow: true }), failure: null, label: 'L' })).toEqual({
      version: 2, atSec: 930, code: 'x', passed: 12, total: 12, tooSlow: true, firstFail: null, label: 'L',
    });
    expect(makeVersion({ version: 1, atSec: 5, code: 'x', result: null, failure: 'worker crashed', label: null })).toEqual({
      version: 1, atSec: 5, code: 'x', passed: 0, total: 0, tooSlow: false, firstFail: 'not tested: worker crashed', label: null,
    });
  });

  it('labels a version from the review or from the described approach', () => {
    const review = { time: 'O(n)', space: 'O(k)', optimal: true, approachId: 'window', quality: [], praise: '' };
    expect(reviewLabel(TEST_PROBLEM, review)).toBe('Sliding window · O(n) time, O(k) space');
    expect(reviewLabel(TEST_PROBLEM, { ...review, approachId: null, time: 'O(n^2)' })).toBe('O(n²) time, O(k) space');
    expect(reviewLabel(TEST_PROBLEM, { ...review, approachId: 'unknown', time: '', space: '' })).toBeNull();

    expect(approachLabel(TEST_PROBLEM, { id: 'brute', quality: 'brute' }, true)).toBe('Brute force · O(n²) time, O(k) space');
    expect(approachLabel(TEST_PROBLEM, { id: 'window', quality: 'optimal' }, false)).toBe('Sliding window · O(n) time, O(k) space');
    // What was said and what the tests measured disagree: no label rather than a wrong one.
    expect(approachLabel(TEST_PROBLEM, { id: 'window', quality: 'optimal' }, true)).toBeNull();
    expect(approachLabel(TEST_PROBLEM, { id: null, quality: 'unclear' }, false)).toBeNull();
    expect(approachLabel(TEST_PROBLEM, null, false)).toBeNull();
    expect(prettyBigO('O(n^3)')).toBe('O(n³)');
  });

  it('decides whether a Run was clean', () => {
    expect(runOk(runResult())).toBe(true);
    expect(runOk(runResult(false))).toBe(false);
    expect(runOk({ ...runResult(), fatal: 'SyntaxError' })).toBe(false);
    expect(runOk({ ...runResult(), timedOut: true })).toBe(false);
    const raised = runResult();
    const second = raised.cases[1];
    if (second) second.error = 'ZeroDivisionError';
    expect(runOk(raised)).toBe(false);
  });
});
