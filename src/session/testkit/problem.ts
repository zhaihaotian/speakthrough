// A small, self-contained problem for the controller tests (the bank's files belong to another
// workstream and may change under us).

import type { JudgeResult, JudgeTestResult, Problem, RunResult } from '@/contracts';

export const TEST_PROBLEM: Problem = {
  id: 'longest-unique-run',
  title: 'Longest Run Without Repeats',
  difficulty: 'medium',
  topics: ['strings', 'sliding window'],
  source: 'bank',
  statement: 'Given a string `s`, return the length of the longest substring with no repeated character.',
  spoken: 'given a string, find the length of the longest substring with no repeating characters.',
  examples: [
    { args: ['abcbdea'], expected: 5, input: '"abcbdea"', output: '5' },
    { args: ['zzzz'], expected: 1, input: '"zzzz"', output: '1' },
  ],
  entry: 'def longest_run(s: str) -> int',
  functionName: 'longest_run',
  starterCode: 'def longest_run(s: str) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: ['sliding window', 'hash map'],
  hidden: {
    constraints: [
      { id: 'empty', fact: 'The string can be empty. Return 0 for an empty string.', keywords: ['empty'] },
      { id: 'case', fact: 'It is case-sensitive.', keywords: ['case'] },
    ],
    edgeCases: [
      { id: 'empty', label: 'empty string', keywords: ['empty'] },
      { id: 'left-backwards', label: '"abba": the left edge must never move backwards', keywords: ['abba'] },
    ],
    approaches: [
      {
        id: 'brute', name: 'brute force', summary: 'Try every start and extend until a repeat.',
        time: 'O(n^2)', space: 'O(k)', tier: 'brute', keywords: ['every start'],
        nudge: 'You look at the same characters again for every start. Can you avoid that?',
      },
      {
        id: 'window', name: 'sliding window', summary: 'Keep the last index of each character and move the left edge.',
        time: 'O(n)', space: 'O(k)', tier: 'optimal', keywords: ['sliding window'],
      },
    ],
    referenceSolution: 'def longest_run(s: str) -> int:\n    return 0\n',
    slowSolution: 'def longest_run(s: str) -> int:\n    return 0\n',
    hints: {
      leading: 'When you see a character that is already in your window, what has to happen to the window?',
      narrower: 'Do you need to start over, or can you keep part of the window?',
      technique: 'Have you thought about a sliding window?',
      keyStep: 'Keep a map from each character to its last index and move the left edge past it.',
    },
    tests: [
      { kind: 'example', args: ['abcbdea'], expected: 5 },
      { kind: 'edge', args: [''], expected: 0, edgeId: 'empty' },
      { kind: 'edge', args: ['abba'], expected: 2, edgeId: 'left-backwards' },
      { kind: 'large', argsPy: '["ab" * 50000]', label: '100,000 characters' },
    ],
    followUps: [
      { kind: 'variant', ask: 'What if each character may appear at most twice?', goodAnswer: 'Keep counts.' },
      { kind: 'scale', ask: 'What if the string came in as a stream?', goodAnswer: 'It already reads once.' },
      { kind: 'testing', ask: 'Which test cases would you write?', goodAnswer: 'Empty, abba, long.' },
    ],
    largeInputSpoken: '100,000 characters',
  },
};

function test(index: number, overrides: Partial<JudgeTestResult> = {}): JudgeTestResult {
  return {
    index, kind: 'edge', label: `"case${index}"`, expected: '1', got: '1', ok: true, error: null,
    ms: 1, refMs: null, tooSlow: false, edgeId: null, ...overrides,
  };
}

/**
 * A hidden-test result with `total` tests; `fail` makes the last one fail. `passed` (with `fail`):
 * how many pass in all, when more than one test fails; the named one stays the shortest.
 */
export function judgeResult(opts: {
  total?: number;
  tooSlow?: boolean;
  fatal?: string;
  fail?: { label: string; expected: string; got: string | null; edgeId?: string | null; error?: string };
  passed?: number;
} = {}): JudgeResult {
  const total = opts.total ?? 12;
  if (opts.fatal !== undefined) {
    return { passed: 0, total, allPassed: false, tooSlow: false, fatal: opts.fatal, tests: [], shortestFail: null, totalMs: 3 };
  }
  const tests = Array.from({ length: total }, (_, i) => test(i));
  let shortestFail: JudgeTestResult | null = null;
  if (opts.fail) {
    shortestFail = test(total - 1, {
      label: opts.fail.label, expected: opts.fail.expected, got: opts.fail.got, ok: false,
      error: opts.fail.error ?? null, edgeId: opts.fail.edgeId ?? null,
    });
    tests[total - 1] = shortestFail;
    const others = Math.max(0, total - 1 - (opts.passed ?? total - 1));
    for (let i = 0; i < others && i < total - 1; i += 1) {
      tests[i] = test(i, { label: `"another failing case ${i}"`, got: '0', ok: false });
    }
  }
  const passed = tests.filter((t) => t.ok).length;
  return {
    passed, total, allPassed: passed === total, tooSlow: opts.tooSlow ?? false, fatal: null, tests, shortestFail, totalMs: 40,
  };
}

export function runResult(ok = true): RunResult {
  return {
    cases: [
      { input: '"abcbdea"', output: ok ? '5' : '4', expected: '5', ok, stdout: '', error: null, ms: 1, custom: false },
      { input: '""', output: '0', expected: null, ok: null, stdout: '', error: null, ms: 1, custom: true },
    ],
    totalMs: 4,
    fatal: null,
    timedOut: false,
  };
}
