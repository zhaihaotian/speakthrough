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
    { args: ['abcbde'], expected: 4, input: '"abcbde"', output: '4', explain: '"cbde" has four different characters.' },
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
    { kind: 'example', args: ['abcbde'] },
    { kind: 'example', args: ['zzzz'] },
    { kind: 'edge', args: [''], edgeId: 'empty', label: '"" (empty)' },
    { kind: 'edge', args: ['a'] },
    { kind: 'edge', args: ['abba'], edgeId: 'left-backwards' },
    { kind: 'edge', args: ['abcdefg'] },
    { kind: 'edge', args: ['aA'] },
    { kind: 'edge', args: ['a b c a'] },
    { kind: 'random', args: ['abcbdea'] },
    { kind: 'random', args: ['tmmzuxt'] },
    { kind: 'random', args: ['pwwkew'] },
    { kind: 'random', args: ['dvdf'] },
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

export function tip(clock: string, said: string | null, better: string, why: string | null = null): Omit<CoachTip, 'id'> {
  return { t: at(clock), kind: 'tip', said, zh: null, better, alts: [], why, source: 'on_device' };
}

export function howto(clock: string, zh: string, better: string, alts: string[]): Omit<CoachTip, 'id'> {
  return { t: at(clock), kind: 'howto', said: null, zh, better, alts, why: null, source: 'on_device' };
}

/**
 * A meter snapshot with a plausible per-task split that adds up to the totals. `voice` is the
 * number of lines the cloud voice read: counted apart from inference, as the telemetry does, but
 * still listed under the `speak` task.
 */
export function meterOf(
  onDevice: number, cloud: number, source: 'device' | 'cloudOnly' = 'device', voice = 0,
): MeterSnapshot {
  const classify = Math.ceil(onDevice / 2);
  const replies = Math.floor(onDevice / 3);
  const tips = onDevice - classify - replies;
  const split = (n: number) => (source === 'device' ? { onDevice: n, cloud: 0, rule: 0 } : { onDevice: 0, cloud: n, rule: 0 });
  const byTask: MeterSnapshot['byTask'] = {};
  if (classify > 0) byTask.classifyUtterance = split(classify);
  if (replies > 0) byTask.interviewerReply = split(replies);
  if (tips > 0) byTask.polishEnglish = split(tips);
  if (cloud > 0) byTask.reviewCode = { onDevice: 0, cloud, rule: 0 };
  if (voice > 0) byTask.speak = { onDevice: 0, cloud: voice, rule: 0 };
  const avgVoiceMs = voice > 0 ? 800 : null;
  if (source === 'cloudOnly') {
    return { onDevice: 0, cloud: onDevice + cloud, voice, rule: 0, avgOnDeviceMs: null, avgCloudMs: 900, avgVoiceMs, byTask };
  }
  return {
    onDevice, cloud, voice, rule: 0,
    avgOnDeviceMs: onDevice > 0 ? 620 : null,
    avgCloudMs: cloud > 0 ? 3100 : null,
    avgVoiceMs,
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
    { input: '"abcbde"', output: '4', expected: '4', ok: true, stdout: '', error: null, ms: 12, custom: false },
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
    { input: '"abcbde"', output: '4', expected: '4', ok: true, stdout: 'window = cbde\n', error: null, ms: 11, custom: false },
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

/**
 * v2 of scenario B, as the real bank judges it: the window's left edge jumps backwards, so four of
 * the thirteen hidden tests fail ("abba" is the shortest) while both visible examples pass. Labels
 * and values are written the way the runner writes them (strings in double quotes).
 */
export function judgeAbba(): JudgeResult {
  const seeds: (Partial<JudgeTestResult> & Pick<JudgeTestResult, 'kind' | 'label'>)[] = [
    { kind: 'example', label: '"abcbde"', expected: '4', got: '4' },
    { kind: 'example', label: '"zzzz"', expected: '1', got: '1' },
    { kind: 'edge', label: '"" (empty)', edgeId: 'empty' },
    { kind: 'edge', label: '"a"', expected: '1', got: '1' },
    { kind: 'edge', label: '"abba"', expected: '2', got: '3', ok: false, edgeId: 'left-backwards' },
    { kind: 'edge', label: '"abcdefg"', expected: '7', got: '7' },
    { kind: 'edge', label: '"aA"', expected: '2', got: '2' },
    { kind: 'edge', label: '"a b c a"', expected: '3', got: '6', ok: false },
    { kind: 'random', label: '"abcbdea"', expected: '5', got: '6', ok: false },
    { kind: 'random', label: '"tmmzuxt"', expected: '5', got: '6', ok: false },
    { kind: 'random', label: '"pwwkew"', expected: '3', got: '3' },
    { kind: 'random', label: '"dvdf"', expected: '3', got: '3' },
    { kind: 'large', label: 'n = 100,000', expected: '2', got: '2', ms: 31, refMs: 28 },
  ];
  const tests = seeds.map((seed, i) => judgeTest(i, seed));
  const failed = tests.filter((t) => !t.ok);
  const shortestFail = failed.find((t) => t.label === '"abba"') ?? null;
  return {
    passed: tests.length - failed.length, total: tests.length, allPassed: false, tooSlow: false, fatal: null, tests,
    shortestFail, totalMs: 64,
  };
}

/**
 * What the silent judge saw for each saved version of scenario B: v1 is the brute force (right
 * answers, far too slow on the large input), v2 has the bug above, v3 is the fix.
 */
export function judgeFor(version: number): JudgeResult {
  const base = judgeAbba();
  if (version === 2) return base;
  const slow = version <= 1;
  const tests = base.tests.map((t) => ({
    ...t, ok: true, got: t.expected, ...(t.kind === 'large' && slow ? { tooSlow: true, ms: 4120 } : {}),
  }));
  return { ...base, tests, passed: tests.length, allPassed: true, tooSlow: slow, shortestFail: null };
}
