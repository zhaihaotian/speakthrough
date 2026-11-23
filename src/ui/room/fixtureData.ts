// Raw material for the room fixtures: the walkthrough's problem, its four code stages, the hidden
// notes (demo mode only) and the small builders the scenes share. Fixture data, not UI constants.

import type {
  CheckItem, CheckState, CoachTip, JudgeResult, JudgeTestResult, MeterSnapshot, PrivacyEntry, ProblemNotes,
  PublicProblem, RunResult, TranscriptLine,
} from '@/contracts';

export const FIXTURE_PROBLEM: PublicProblem = {
  id: 'longest-substring-without-repeating',
  title: 'Longest Substring Without Repeating Characters',
  difficulty: 'medium',
  topics: ['strings', 'sliding window', 'hash map'],
  source: 'bank',
  statement:
    'Given a string `s`, return the length of the longest contiguous substring in which no character appears more than once.',
  spoken: 'given a string, find the length of the longest substring with no repeating characters.',
  examples: [
    { args: ['abcbdea'], expected: 5, input: '"abcbdea"', output: '5', explain: '"cbdea" has five different characters.' },
    { args: ['zzzz'], expected: 1, input: '"zzzz"', output: '1' },
  ],
  entry: 'def length_of_longest_substring(s: str) -> int',
  functionName: 'length_of_longest_substring',
  starterCode: 'def length_of_longest_substring(s: str) -> int:\n    pass\n',
  compare: 'exact',
  speechPhrases: ['sliding window', 'hash map', 'last seen index'],
};

const SIGNATURE = 'def length_of_longest_substring(s: str) -> int:';

export const CODE_BRUTE = `${SIGNATURE}
    best = 0
    for i in range(len(s)):
        seen = set()
        for j in range(i, len(s)):
            if s[j] in seen:
                break
            seen.add(s[j])
            best = max(best, j - i + 1)
    return best
`;

export const CODE_PARTIAL = `${SIGNATURE}
    last_seen = {}
    best = 0
    left = 0
    for right, ch in enumerate(s):
        # TODO: when do I move left?
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
`;

export const CODE_BUGGY = `${SIGNATURE}
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
`;

export const CODE_FULL = `${SIGNATURE}
    last_seen = {}          # char -> last index
    best = 0
    left = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
`;

/** Shown only when `debug.enabled`; the tests assert none of this text leaks when it is off. */
export const FIXTURE_NOTES: ProblemNotes = {
  constraints: [
    { id: 'empty', fact: 'The string can be empty. Return 0 for an empty string.', keywords: ['empty'] },
    { id: 'case', fact: 'It is case-sensitive.', keywords: ['case'] },
    { id: 'length', fact: 'The string has at most 100,000 characters.', keywords: ['length'] },
  ],
  edgeCases: [
    { id: 'empty', label: 'empty string', keywords: ['empty'] },
    { id: 'left-backwards', label: '"abba": the left edge must never move backwards', keywords: ['abba'] },
  ],
  approaches: [
    {
      id: 'brute', name: 'brute force', summary: 'Try every start and extend until a repeat.',
      time: 'O(n^2)', space: 'O(k)', tier: 'brute', keywords: ['brute force'],
      nudge: 'You look at the same characters again for every starting point. Can you avoid that?',
    },
    {
      id: 'window-last-seen', name: 'sliding window with last-seen indexes',
      summary: 'Keep the last index of each character; on a repeat inside the window, move the left edge past it.',
      time: 'O(n)', space: 'O(k)', tier: 'optimal', keywords: ['sliding window'],
    },
  ],
  referenceSolution: CODE_FULL,
  slowSolution: CODE_BRUTE,
  hints: {
    leading: "Think about it this way: when you see a character that's already in your window, what has to happen to the window?",
    narrower: 'When you hit a repeat, do you need to start over, or can you keep part of the window?',
    technique: 'Have you thought about a sliding window, where you remember where you last saw each character?',
    keyStep: 'On a repeat inside the window, move the left edge to one past its last index, and never backwards.',
  },
  tests: [
    { kind: 'example', args: ['abcbdea'] },
    { kind: 'example', args: ['zzzz'] },
    { kind: 'edge', args: [''], edgeId: 'empty' },
    { kind: 'edge', args: ['abba'], edgeId: 'left-backwards' },
    { kind: 'random', args: ['pwwkew'] },
    { kind: 'large', argsPy: '["ab" * 50000]', label: 'n = 100,000' },
  ],
  followUps: [
    { kind: 'variant', ask: "Let's extend it: what if each character may appear at most twice in the window?", goodAnswer: 'Keep a count per character.' },
    { kind: 'scale', ask: 'What if the string came in as a stream, too large to keep in memory?', goodAnswer: 'One pass; memory is the map.' },
  ],
  largeInputSpoken: '100,000 characters',
};

/** mm:ss → seconds, so the scenes read like the walkthrough's step data. */
export function at(clock: string): number {
  const [m = '0', s = '0'] = clock.split(':');
  return Number(m) * 60 + Number(s);
}

type LineSeed = Omit<TranscriptLine, 'id'>;

export function you(clock: string, text: string, tag: string, extra: Partial<LineSeed> = {}): LineSeed {
  return {
    t: at(clock), who: 'you', text, tag, source: null, latencyMs: null, hintLevel: null, askChip: false,
    typed: false, ...extra,
  };
}

export function ivw(
  clock: string, text: string, source: TranscriptLine['source'], latencyMs: number | null = null,
  hintLevel: number | null = null,
): LineSeed {
  return { t: at(clock), who: 'interviewer', text, tag: null, source, latencyMs, hintLevel, askChip: false, typed: false };
}

export function sys(clock: string, text: string): LineSeed {
  return {
    t: at(clock), who: 'system', text, tag: null, source: null, latencyMs: null, hintLevel: null, askChip: false,
    typed: false,
  };
}

/** Stable ids by position, so a scene that extends another keeps the earlier lines' ids. */
export function withIds(seeds: LineSeed[]): TranscriptLine[] {
  return seeds.map((seed, i) => ({ ...seed, id: `line-${i + 1}` }));
}

export function tip(clock: string, said: string, better: string, why: string | null = null): Omit<CoachTip, 'id'> {
  return { t: at(clock), kind: 'tip', said, zh: null, better, alts: [], why, source: 'on_device' };
}

export function howto(clock: string, zh: string, better: string, alts: string[]): Omit<CoachTip, 'id'> {
  return { t: at(clock), kind: 'howto', said: null, zh, better, alts, why: null, source: 'on_device' };
}

/** A meter snapshot with a plausible per-task split that adds up to the two totals. */
export function meterOf(onDevice: number, cloud: number, source: 'device' | 'cloudOnly' = 'device'): MeterSnapshot {
  const classify = Math.ceil(onDevice / 2);
  const replies = Math.floor(onDevice / 3);
  const tips = onDevice - classify - replies;
  const split = (n: number) => (source === 'device' ? { onDevice: n, cloud: 0, rule: 0 } : { onDevice: 0, cloud: n, rule: 0 });
  const byTask: MeterSnapshot['byTask'] = {};
  if (classify > 0) byTask.classifyUtterance = split(classify);
  if (replies > 0) byTask.interviewerReply = split(replies);
  if (tips > 0) byTask.polishEnglish = split(tips);
  if (cloud > 0) byTask.reviewCode = { onDevice: 0, cloud, rule: 0 };
  if (source === 'cloudOnly') {
    return { onDevice: 0, cloud: onDevice + cloud, rule: 0, avgOnDeviceMs: null, avgCloudMs: 900, byTask };
  }
  return {
    onDevice, cloud, rule: 0,
    avgOnDeviceMs: onDevice > 0 ? 620 : null,
    avgCloudMs: cloud > 0 ? 3100 : null,
    byTask,
  };
}

export const PRIVACY_SPEECH: PrivacyEntry = { t: 0, where: 'device', what: 'Speech → text', data: 'your voice' };
export const PRIVACY_RUN: PrivacyEntry = { t: at('07:30'), where: 'device', what: 'Run', data: 'your code' };
export const PRIVACY_JUDGE: PrivacyEntry = { t: at('08:10'), where: 'device', what: 'Hidden tests', data: 'your code' };
export const PRIVACY_REVIEW: PrivacyEntry = {
  t: at('17:30'), where: 'cloud', what: 'Complexity check', data: 'your code + the problem',
};

export function check(clock: string, by: CheckState['by'], detail: string): CheckState {
  return { at: at(clock), by, detail };
}

export type CheckSeed = Partial<Record<CheckItem, CheckState>>;

/** The walkthrough's Run panel at 07:30: both examples and the candidate's own empty string. */
export const RUN_EXAMPLES: RunResult = {
  cases: [
    { input: '"abcbdea"', output: '5', expected: '5', ok: true, stdout: '', error: null, ms: 12, custom: false },
    { input: '"zzzz"', output: '1', expected: '1', ok: true, stdout: '', error: null, ms: 9, custom: false },
    { input: '""', output: '0', expected: null, ok: null, stdout: '', error: null, ms: 8, custom: true },
  ],
  totalMs: 40,
  fatal: null,
  timedOut: false,
};

/** Not in the walkthrough, but every part of the output panel needs a picture: a wrong answer, a print, a traceback. */
export const RUN_FAILING: RunResult = {
  cases: [
    { input: '"abcbdea"', output: '5', expected: '5', ok: true, stdout: 'window = cbdea\n', error: null, ms: 11, custom: false },
    { input: '"zzzz"', output: '1', expected: '1', ok: true, stdout: '', error: null, ms: 9, custom: false },
    { input: '"abba"', output: '3', expected: null, ok: null, stdout: '', error: null, ms: 9, custom: true },
    {
      input: '5', output: null, expected: null, ok: null, stdout: '',
      error: 'Traceback (most recent call last):\n  File "solution.py", line 5, in length_of_longest_substring\nTypeError: \'int\' object is not iterable',
      ms: 6, custom: true,
    },
  ],
  totalMs: 52,
  fatal: null,
  timedOut: false,
};

function judgeTest(index: number, seed: Partial<JudgeTestResult> & Pick<JudgeTestResult, 'kind' | 'label'>): JudgeTestResult {
  return { index, expected: '0', got: '0', ok: true, error: null, ms: 1, refMs: null, tooSlow: false, edgeId: null, ...seed };
}

/** v2 of scenario B: eleven tests pass, "abba" returns 3 instead of 2. */
export function judgeAbba(): JudgeResult {
  const passing: Pick<JudgeTestResult, 'kind' | 'label'>[] = [
    { kind: 'example', label: '"abcbdea"' }, { kind: 'example', label: '"zzzz"' }, { kind: 'edge', label: '""' },
    { kind: 'edge', label: '"a"' }, { kind: 'edge', label: '"abcdef"' }, { kind: 'random', label: '"pwwkew"' },
    { kind: 'random', label: '"dvdf"' }, { kind: 'random', label: '"tmmzuxt"' }, { kind: 'random', label: '"anviaj"' },
    { kind: 'random', label: '"aab"' },
  ];
  const tests: JudgeTestResult[] = passing.map((seed, i) => judgeTest(i, seed));
  const abba = judgeTest(10, { kind: 'edge', label: '"abba"', expected: '2', got: '3', ok: false, edgeId: 'left-backwards' });
  tests.push(abba, judgeTest(11, { kind: 'large', label: 'n = 100,000', ms: 31, refMs: 28 }));
  return { passed: 11, total: 12, allPassed: false, tooSlow: false, fatal: null, tests, shortestFail: abba, totalMs: 64 };
}
