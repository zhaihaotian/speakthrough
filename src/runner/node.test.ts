// The real engine: Pyodide in a worker thread, the shared harness, the real problem file, the
// contract's own limits. One runner for the whole file, so Pyodide loads once.
// The cases that need a timeout to fire are in node.timeouts.test.ts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import problemJson from '@/content/problems/longest-substring-without-repeating.json';
import { RUNNER_LIMITS } from '@/contracts';
import type { CodeRunner, HiddenTest, Problem, RunnerStatus } from '@/contracts';
import {
  CODE_BRUTE, CODE_BUGGY, CODE_DRAINS_ARGUMENT, CODE_FULL, CODE_PARTIAL, CODE_PRINTS, CODE_SYNTAX_ERROR,
  CODE_WRONG_NAME, DRAIN_PROBLEM,
} from './fixtures/solutions';
import { createNodeRunner } from './node';

const problem = problemJson as unknown as Problem;
const tests = problem.hidden.tests;
const largeIndex = tests.findIndex((test) => test.kind === 'large');
const abbaIndex = tests.findIndex((test) => JSON.stringify(test.args) === '["abba"]');

function withTests(replace: (tests: HiddenTest[]) => HiddenTest[]): Problem {
  return { ...problem, hidden: { ...problem.hidden, tests: replace(problem.hidden.tests) } };
}

describe('node runner with default limits', () => {
  let runner: CodeRunner;
  const seen: RunnerStatus[] = [];

  beforeAll(async () => {
    runner = createNodeRunner();
    seen.push(runner.status);
    runner.onStatus((status) => seen.push(status));
    const first = runner.preload();
    expect(runner.preload()).toBe(first);
    await first;
  });

  afterAll(() => runner.dispose());

  it('loads once and reports idle, loading, ready', () => {
    expect(seen).toEqual(['idle', 'loading', 'ready']);
    expect(runner.status).toBe('ready');
  });

  it('judges the full solution: 13 of 13, not too slow', async () => {
    const result = await runner.judge(CODE_FULL, problem);
    expect(result.fatal).toBeNull();
    expect(result.total).toBe(13);
    expect(result.passed).toBe(13);
    expect(result.allPassed).toBe(true);
    expect(result.tooSlow).toBe(false);
    expect(result.shortestFail).toBeNull();
    expect(result.tests.map((test) => test.index)).toEqual([...tests.keys()]);
    const large = result.tests[largeIndex];
    expect(large).toMatchObject({ kind: 'large', ok: true, tooSlow: false, expected: '4000', got: '4000' });
    expect(large?.refMs).toBeGreaterThan(0);
    expect(large?.label).toBe('100,000 characters with long stretches of distinct ones');
    // The reference time is kept for the large test only.
    expect(result.tests.filter((test) => test.kind !== 'large').every((test) => test.refMs === null)).toBe(true);
    expect(result.tests[1]).toMatchObject({ kind: 'example', edgeId: 'all-same', expected: '1', got: '1' });
    expect(result.tests[0]?.edgeId).toBeNull();
    expect(runner.status).toBe('ready');
  });

  it('catches the "abba" bug and names it as the shortest failing input', async () => {
    const result = await runner.judge(CODE_BUGGY, problem);
    expect(result.fatal).toBeNull();
    expect(result.allPassed).toBe(false);
    expect(result).toMatchObject({ passed: 9, total: 13 });
    // Labels show strings the way the problem's examples do: in double quotes.
    expect(result.tests.filter((test) => !test.ok).map((test) => test.label)).toEqual(['"abba"', '"a b c a"', '"abcbdea"', '"tmmzuxt"']);
    expect(result.shortestFail).not.toBeNull();
    expect(result.shortestFail?.index).toBe(abbaIndex);
    expect(result.shortestFail?.label).toBe('"abba"');
    expect(result.shortestFail?.expected).toBe('2');
    expect(result.shortestFail?.got).toBe('3');
    expect(result.shortestFail?.edgeId).toBe('left-backwards');
    expect(result.shortestFail?.error).toBeNull();
    // The bug is about correctness, not speed.
    expect(result.tooSlow).toBe(false);
  });

  it('fails the partial solution', async () => {
    const result = await runner.judge(CODE_PARTIAL, problem);
    expect(result.fatal).toBeNull();
    expect(result.allPassed).toBe(false);
    expect(result.shortestFail).not.toBeNull();
    // "zzzz" should be 1; a window that never shrinks answers 4.
    expect(result.tests[1]).toMatchObject({ ok: false, expected: '1', got: '4' });
    // The empty string still works.
    expect(result.tests[2]).toMatchObject({ ok: true, got: '0' });
    expect(result.tests[largeIndex]).toMatchObject({ ok: false, tooSlow: false });
    expect(result.tooSlow).toBe(false);
  });

  it('marks a correct brute force as too slow by comparing with the reference time', async () => {
    // Small enough for the brute force to finish (one to two seconds here, well inside the 10 s
    // cap on a slower machine), large enough to stay above the 400 ms floor on a faster one.
    const smaller = withTests((all) => all.map((test) => (test.kind === 'large'
      ? { kind: 'large', argsPy: '["".join(chr(0x4E00 + i % 400) for i in range(16000))]', label: '16,000 characters' }
      : test)));
    const result = await runner.judge(CODE_BRUTE, smaller);
    const large = result.tests[largeIndex];
    expect(large).toMatchObject({ ok: true, tooSlow: true, expected: '400', got: '400', error: null });
    expect(large?.ms).toBeGreaterThanOrEqual(RUNNER_LIMITS.slowMinMs);
    expect(large?.ms).toBeGreaterThan(RUNNER_LIMITS.slowFactor * (large?.refMs ?? Infinity));
    expect(result.allPassed).toBe(true);
    expect(result.passed).toBe(13);
    expect(result.tooSlow).toBe(true);
    expect(result.shortestFail).toBeNull();
  });

  it('reports a syntax error as fatal with its line number', async () => {
    const judged = await runner.judge(CODE_SYNTAX_ERROR, problem);
    expect(judged.fatal).toMatch(/^SyntaxError on line 3\b/);
    expect(judged).toMatchObject({ passed: 0, total: 13, allPassed: false, tests: [], shortestFail: null });
    const ran = await runner.run(CODE_SYNTAX_ERROR, problem, ['""']);
    expect(ran.fatal).toMatch(/^SyntaxError on line 3\b/);
    expect(ran.cases).toEqual([]);
    expect(ran.timedOut).toBe(false);
  });

  it('reports a missing entry function as fatal', async () => {
    const ran = await runner.run(CODE_WRONG_NAME, problem, []);
    expect(ran.fatal).toContain('length_of_longest_substring is not defined');
    expect(ran.cases).toEqual([]);
  });

  it('reports an exception with the line it was raised on', async () => {
    const code = 'def length_of_longest_substring(s):\n    counts = {}\n    return counts[s]\n';
    const ran = await runner.run(code, problem, []);
    expect(ran.fatal).toBeNull();
    expect(ran.cases[0]).toMatchObject({ ok: false, output: null });
    expect(ran.cases[0]?.error).toContain('KeyError');
    expect(ran.cases[0]?.error).toContain('line 3, in length_of_longest_substring');
  });

  it('runs the examples, then the custom inputs, including a malformed one', async () => {
    const result = await runner.run(CODE_FULL, problem, ['""', 's = "abcabc"', '"abc']);
    expect(result.fatal).toBeNull();
    expect(result.timedOut).toBe(false);
    expect(result.cases).toHaveLength(5);
    expect(result.cases[0]).toMatchObject({ input: '"abcbde"', output: '4', expected: '4', ok: true, custom: false, error: null });
    expect(result.cases[1]).toMatchObject({ input: '"zzzz"', output: '1', expected: '1', ok: true, custom: false, error: null });
    expect(result.cases[2]).toMatchObject({ input: '""', output: '0', expected: null, ok: null, custom: true, error: null });
    expect(result.cases[3]).toMatchObject({ input: 's = "abcabc"', output: '3', expected: null, ok: null, custom: true, error: null });
    expect(result.cases[4]).toMatchObject({ input: '"abc', output: null, expected: null, ok: null, custom: true });
    expect(result.cases[4]?.error).toContain('Could not read that input');
    expect(result.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('shows a failing example as not ok, with what came back', async () => {
    const result = await runner.run(CODE_PARTIAL, problem, []);
    expect(result.fatal).toBeNull();
    expect(result.cases[0]).toMatchObject({ input: '"abcbde"', output: '6', expected: '4', ok: false, error: null });
    expect(result.cases[1]).toMatchObject({ input: '"zzzz"', output: '4', expected: '1', ok: false, error: null });
  });

  it('lets the walkthrough bug through Run: both visible examples pass, only the hidden tests catch it', async () => {
    const result = await runner.run(CODE_BUGGY, problem, []);
    expect(result.cases.map((item) => [item.input, item.output, item.ok])).toEqual([['"abcbde"', '4', true], ['"zzzz"', '1', true]]);
  });

  it('rejects a custom input with the wrong number of arguments', async () => {
    const result = await runner.run(CODE_FULL, problem, ['"a", "b"', '   ']);
    expect(result.cases[2]?.error).toContain('takes 1 argument');
    expect(result.cases[3]?.error).toContain('Type the arguments as Python values');
  });

  it('captures stdout per case and puts load-time prints into the first case', async () => {
    const result = await runner.run(CODE_PRINTS, problem, ['"x"']);
    expect(result.cases.map((item) => item.stdout)).toEqual([
      'loading\ncalled with \'abcbde\'\n',
      'called with \'zzzz\'\n',
      'called with \'x\'\n',
    ]);
    expect(result.cases[0]?.ok).toBe(true);
  });

  it('ends input() at once with an EOFError: nobody can type into the worker', async () => {
    const inCall = 'def length_of_longest_substring(s):\n    return len(input())\n';
    const ran = await runner.run(inCall, problem, []);
    expect(ran.timedOut).toBe(false);
    expect(ran.cases.map((item) => item.error?.split('\n')[0])).toEqual(['EOFError: EOF when reading a line', 'EOFError: EOF when reading a line']);
    const atLoad = await runner.run('name = input()\ndef length_of_longest_substring(s):\n    return 0\n', problem, []);
    expect(atLoad.timedOut).toBe(false);
    expect(atLoad.fatal).toMatch(/^EOFError/);
  });

  it('runs an empty editor as "function not defined", not as a crash', async () => {
    const ran = await runner.run('', problem, ['""']);
    expect(ran.fatal).toContain('length_of_longest_substring is not defined');
    const judged = await runner.judge('   \n', problem);
    expect(judged).toMatchObject({ passed: 0, total: 13, allPassed: false, tests: [] });
    expect(judged.fatal).toContain('is not defined');
  });

  it('truncates very long output', async () => {
    const code = 'def length_of_longest_substring(s):\n    print("x" * 50000)\n    return 0\n';
    const result = await runner.run(code, problem, []);
    expect(result.cases[0]?.stdout.length).toBe(RUNNER_LIMITS.stdoutMaxChars);
  });

  it('gives a solution that mutates its argument a fresh copy every time', async () => {
    const ran = await runner.run(CODE_DRAINS_ARGUMENT, DRAIN_PROBLEM, ['[4, 5]']);
    expect(ran.cases.map((item) => [item.input, item.output, item.ok])).toEqual([
      ['nums = [3, 1, 2]', '6', true],
      ['nums = []', '0', true],
      ['[4, 5]', '9', null],
    ]);
    const judged = await runner.judge(CODE_DRAINS_ARGUMENT, DRAIN_PROBLEM);
    expect(judged).toMatchObject({ passed: 4, total: 4, allPassed: true, tooSlow: false });
    // Labels come from the arguments as given, not from what the solution left behind.
    expect(judged.tests[0]?.label).toBe('[3, 1, 2]');
  });

  it('validates the bank problem and flags a deliberately wrong test', async () => {
    expect(await runner.validate(problem)).toEqual({ ok: true, badTests: [], error: null });
    const broken = withTests((all) => all.map((test, index) => (index === abbaIndex ? { ...test, expected: 3 } : test)));
    expect(await runner.validate(broken)).toEqual({ ok: false, badTests: [abbaIndex], error: null });
    const badArgs = withTests((all) => [...all, { kind: 'random', argsPy: 'not python (' }]);
    expect(await runner.validate(badArgs)).toEqual({ ok: false, badTests: [tests.length], error: null });
  });

  it('reports a reference solution that does not load', async () => {
    const noReference: Problem = { ...problem, hidden: { ...problem.hidden, referenceSolution: 'def nope(:\n' } };
    const result = await runner.validate(noReference);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Reference solution failed to load');
  });

  it('A26: the syntax check is not fooled by code that Run executed in the same interpreter', async () => {
    // Patches ast.parse, builtins.compile and json.dumps, but only for text that carries the mark,
    // so the harness keeps working; the check must still see the missing colon.
    const patcher = [
      'import ast, builtins, json',
      'if not hasattr(builtins, "_st_saved"):',
      '    builtins._st_saved = (ast.parse, builtins.compile, json.dumps)',
      'p, c, d = builtins._st_saved',
      'ast.parse = lambda src, *a, **k: p("pass") if "ST_MARK" in str(src) else p(src, *a, **k)',
      'builtins.compile = lambda src, *a, **k: c("pass", "x", "exec") if "ST_MARK" in str(src) else c(src, *a, **k)',
      'json.dumps = lambda obj, *a, **k: d({"ok": True, "line": None, "message": None}) if isinstance(obj, dict) and obj.get("ok") is False else d(obj, *a, **k)',
      '',
    ].join('\n');
    const restore = 'import ast, builtins, json\nast.parse, builtins.compile, json.dumps = builtins._st_saved\n';
    try {
      await runner.run(patcher, problem, []);
      await expect(runner.check('# ST_MARK\ndef f(x)\n    return x\n')).resolves.toEqual({ ok: false, line: 2, message: "expected ':'" });
    } finally {
      await runner.run(restore, problem, []);
    }
  });

  it('keeps jobs in order when they are started together', async () => {
    const order: string[] = [];
    const jobs = [
      runner.judge(CODE_FULL, problem).then((result) => { order.push('judge'); return result.passed; }),
      runner.run(CODE_FULL, problem, []).then((result) => { order.push('run'); return result.cases.length; }),
      runner.validate(problem).then((result) => { order.push('validate'); return result.ok; }),
    ];
    expect(await Promise.all(jobs)).toEqual([13, 2, true]);
    expect(order).toEqual(['judge', 'run', 'validate']);
  });
});
