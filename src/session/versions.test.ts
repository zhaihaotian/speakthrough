import { describe, expect, it } from 'vitest';
import type { JudgeResult, JudgeTestResult } from '@/contracts';
import {
  CODE_V1, CODE_V2, CRASH_V1, CRASH_V2, JUDGE_V1, JUDGE_V2, SUMMARY_V1, SUMMARY_V2,
} from './fixtures/evidenceCoinChange';
import { judgeResult, runResult, TEST_PROBLEM } from './testkit/problem';
import {
  approachLabel, firstFailLabel, makeVersion, parseCrash, prettyBigO, reviewLabel, runOk, summarizeJudge,
} from './versions';

describe('versions', () => {
  // v0.3 adds `crashed` and `shortestFail.crash`; every v0.2 field keeps its value.
  it('summarises a judge result for the policy', () => {
    expect(summarizeJudge(judgeResult())).toEqual({
      passed: 12, total: 12, allPassed: true, tooSlow: false, error: null, shortestFail: null, crashed: 0,
    });
    expect(summarizeJudge(judgeResult({ tooSlow: true }))).toMatchObject({ allPassed: true, tooSlow: true });
    expect(summarizeJudge(judgeResult({ fail: { label: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards' } }))).toEqual({
      passed: 11, total: 12, allPassed: false, tooSlow: false, error: null, crashed: 0,
      shortestFail: { input: '"abba"', expected: '2', got: '3', edgeId: 'left-backwards', crash: null },
    });
    // A test that raised has no return value to quote.
    expect(summarizeJudge(judgeResult({ fail: { label: '""', expected: '0', got: null, error: 'IndexError: string index out of range' } })).shortestFail)
      .toEqual({
        input: '""', expected: '0', got: 'an error', edgeId: null,
        crash: { type: 'IndexError', message: 'string index out of range', line: null, lineText: null },
      });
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

  describe('v0.3 crash facts', () => {
    /** One failing test with this error text, as the shortest failure. */
    function crashedWith(error: string): JudgeResult {
      const fail: JudgeTestResult = {
        index: 0, kind: 'edge', label: 'coins = [2], amount = 3', expected: '-1', got: null, ok: false, error,
        ms: 1, refMs: null, tooSlow: false, edgeId: 'impossible',
      };
      return { passed: 0, total: 1, allPassed: false, tooSlow: false, fatal: null, tests: [fail], shortestFail: fail, totalMs: 1 };
    }

    it('A9 (runner part): summarizeJudge(JUDGE_V1, CODE_V1) equals SUMMARY_V1: IndexError on line 10 with its text', () => {
      expect(summarizeJudge(JUDGE_V1, CODE_V1)).toEqual(SUMMARY_V1);
      expect(summarizeJudge(JUDGE_V1, CODE_V1).shortestFail?.crash).toEqual(CRASH_V1);
    });

    it('A14 (runner part): summarizeJudge(JUDGE_V2, CODE_V2) equals SUMMARY_V2: line 5, 4 crashes, 11 of 15', () => {
      expect(summarizeJudge(JUDGE_V2, CODE_V2)).toEqual(SUMMARY_V2);
      expect(summarizeJudge(JUDGE_V2, CODE_V2).shortestFail?.crash).toEqual(CRASH_V2);
    });

    it('A9 (runner part): lineText comes from the judged code, not the editor now; none without it', () => {
      // The V1 crash line read from V2 is still line 10 of V2 (same text there): use a code that differs.
      const edited = CODE_V1.replace('dp[i] = min(dp[i] , dp[i - value] + 1)', 'dp[i] = min(dp[i], dp[i - value] + 1)  # fixed?');
      expect(summarizeJudge(JUDGE_V1, edited).shortestFail?.crash?.lineText).toBe('dp[i] = min(dp[i], dp[i - value] + 1)  # fixed?');
      expect(summarizeJudge(JUDGE_V1).shortestFail?.crash).toEqual({ ...CRASH_V1, lineText: null });
    });

    it('A9 (runner part): a timeout is type Timeout with no line', () => {
      const summary = summarizeJudge(crashedWith('Timed out after 4 s'), CODE_V1);
      expect(summary.shortestFail).toMatchObject({ got: 'nothing (it keeps running)', crash: { type: 'Timeout', message: '', line: null, lineText: null } });
      expect(summary.crashed).toBe(1);
    });

    it('A9 (runner part): a crash outside the candidate\'s file has line null', () => {
      expect(summarizeJudge(crashedWith('TypeError: \'NoneType\' object is not iterable'), CODE_V1).shortestFail?.crash)
        .toEqual({ type: 'TypeError', message: "'NoneType' object is not iterable", line: null, lineText: null });
    });

    it('A14 (runner part): three frames, innermost last; a frame past the end of the code has no text', () => {
      const error = 'RecursionError: maximum recursion depth exceeded\n  line 3, in solve\n  line 5, in go\n  line 7, in go';
      expect(parseCrash(error, 'a\nb\nc\nd\ne\nf\n      deep()   \n')).toEqual({
        type: 'RecursionError', message: 'maximum recursion depth exceeded', line: 7, lineText: 'deep()',
      });
      expect(parseCrash(error, 'one line')).toMatchObject({ line: 7, lineText: null });
    });

    it('A14 (runner part): exceptions with no message, runner-worded crashes and long lines', () => {
      expect(parseCrash('ZeroDivisionError\n  line 2, in f', 'def f():\n    return 1 / 0\n'))
        .toEqual({ type: 'ZeroDivisionError', message: '', line: 2, lineText: 'return 1 / 0' });
      expect(parseCrash('Python stopped while running this test: out of memory'))
        .toEqual({ type: 'Error', message: 'Python stopped while running this test: out of memory', line: null, lineText: null });
      expect(parseCrash('RecursionError: the recursion is too deep for Python in the browser (stack overflow).'))
        .toMatchObject({ type: 'RecursionError', line: null });
      const long = `    x = ${'a + '.repeat(60)}a`;
      const text = parseCrash('NameError: name \'a\' is not defined\n  line 1, in f', long)?.lineText ?? '';
      expect(text).toHaveLength(120);
      expect(text.endsWith('…')).toBe(true);
    });

    it('A9 (runner part): a wrong returned value has crash null; tests not run do not count as crashes', () => {
      const wrong = summarizeJudge(judgeResult({ fail: { label: '"abba"', expected: '2', got: '3' } }), 'code');
      expect(wrong.shortestFail?.crash).toBeNull();
      expect(wrong.crashed).toBe(0);
      const notRun = crashedWith('Not run: two cases did not finish, so the rest were skipped.');
      expect(summarizeJudge(notRun).crashed).toBe(0);
      expect(parseCrash('Reference solution failed: ValueError')).toBeNull();
    });

    it('A9 (runner part): tests the reference solution failed are not counted as the candidate\'s crashes', () => {
      const wrong = judgeResult({ fail: { label: '"abba"', expected: '2', got: '3' } });
      const referenceFailures = [
        'The reference solution timed out after 4 s',
        'The reference solution stopped: out of memory',
        'The reference solution stopped: stack overflow (the recursion is too deep for Python in the browser)',
        'Python stopped while running the reference solution: out of memory',
        'This test could not be set up: SyntaxError: invalid syntax',
        'This test could not be run: bad arguments',
      ];
      const tests = [...wrong.tests, ...referenceFailures.map((error, i) => ({
        index: 100 + i, kind: 'edge' as const, label: `t${i}`, expected: '0', got: null, ok: false, error,
        ms: 0, refMs: null, tooSlow: false, edgeId: null,
      }))];
      const summary = summarizeJudge({ ...wrong, tests }, 'code');
      expect(summary.crashed).toBe(0);
      expect(summary.shortestFail?.crash).toBeNull();
      for (const error of referenceFailures) expect(parseCrash(error)).toBeNull();
      // One real crash of the candidate's code among them is still counted.
      const candidateCrash = { ...tests[tests.length - 1]!, index: 200, error: 'IndexError: list index out of range\n  line 2, in f' };
      const withCrash = summarizeJudge({ ...wrong, tests: [...tests, candidateCrash] });
      expect(withCrash.crashed).toBe(1);
    });

    it('A9 (runner part): the old fields are unchanged for iteration-1 results', () => {
      const old = judgeResult({ fail: { label: '""', expected: '0', got: null, error: 'Timed out after 4 s' } });
      const { crashed, shortestFail, ...rest } = summarizeJudge(old);
      expect(rest).toEqual({ passed: 11, total: 12, allPassed: false, tooSlow: false, error: null });
      expect(crashed).toBe(1);
      expect(shortestFail).toMatchObject({ input: '""', expected: '0', got: 'nothing (it keeps running)', edgeId: null });
      expect(summarizeJudge(judgeResult({ fatal: 'SyntaxError on line 3: invalid syntax' }))).toEqual({
        passed: 0, total: 12, allPassed: false, tooSlow: false, error: 'SyntaxError on line 3: invalid syntax', shortestFail: null, crashed: 0,
      });
    });
  });
});
