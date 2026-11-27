// The owner's real spoken session of 2026-11-24 (coin-change), cleaned, as replay data for the turn
// path tests. Cleaned means: no profanity verbatim (one
// line is a neutral frustration phrase), no personal data, no audio.
//
// What is measured and what is estimated:
// - `endedAt` of each segment is the time the app recorded for it (whole seconds since the start).
// - `startedAt` is ESTIMATED: 0.4 s per word before `endedAt`, never before the previous segment.
// - `draft` is what the on-device recogniser wrote (the record). `heard` is what a correct hearing
//   would give; for fragments whose words cannot be recovered it is a reasonable guess (`guess`).
// - Code v1 / v2 are exact (trailing spaces included). The judge results were produced by running
//   src/runner/harness.py (CPython) on them against the coin-change hidden tests; per-test `ms` and
//   `refMs` are not part of the fixture (0 / null).
// - Every timing assertion built on this file is PROVISIONAL until a recording with real segment
//   start times exists.

import type { CrashInfo, JudgeResult, JudgeSummary, JudgeTestResult, TurnLang } from '@/contracts';

export const EVIDENCE_PROBLEM_ID = 'coin-change';

export interface EvidenceSegment {
  /** Seconds since the start (estimated: 0.4 s per word). */
  startedAt: number;
  /** Seconds since the start (recorded). */
  endedAt: number;
  /** The draft recogniser's words, as recorded. */
  draft: string;
  /** What a correct hearing gives (English; for Mandarin, the English meaning). */
  heard: string;
  lang: TurnLang;
  /** `heard` is a guess: the record does not say what the words were. */
  guess?: true;
}

const seg = (startedAt: number, endedAt: number, draft: string, heard: string, extra: Partial<EvidenceSegment> = {}): EvidenceSegment =>
  ({ startedAt, endedAt, draft, heard, lang: 'en', ...extra });

export const EVIDENCE_SEGMENTS: readonly EvidenceSegment[] = [
  seg(29.2, 30, 'ok so', 'Okay, so'),
  seg(32.2, 33, 'Coins is', 'coins is'),
  seg(33.2, 36, 'Like how many consent will it have', 'like, how many coins will it have?'),
  seg(59.8, 67, 'Okay so there are most 12 coin values and what will be the like maximum of the amount',
    'Okay, so there are at most 12 coin values, and what will be the, like, maximum of the amount?'),
  seg(83.2, 86, 'Okay so there would be most 20', 'Okay, so there would be at most 20,000.'),
  seg(88.4, 92, 'Uh okay and So left first left let me', 'Uh, okay, and so first, let me', { guess: true }),
  seg(95.0, 101, 'Now the coins is 1 5 10 and we got am So ah okay cool', 'Now the coins are 1, 5, 10 and we got the amount. So, ah, okay, cool.'),
  seg(101.1, 103, 'Okay cuz I think I know', "Okay, 'cause I think I know"),
  seg(103.1, 105, 'Right way to do it so', 'the right way to do it, so'),
  seg(106.0, 108, 'Assume that we have a', 'assume that we have a'),
  seg(108.6, 109, 'Um', 'um'),
  seg(139.6, 142, 'Oh Okay assume we we have', 'Oh, okay, assume we have'),
  seg(143.4, 145, 'An area which is', 'an array which is'),
  seg(147.8, 149, 'You go to', 'equal to', { guess: true }),
  seg(150.4, 152, 'So this is the', 'so this is the'),
  seg(153.0, 155, 'The initial value would be', 'the initial value would be'),
  seg(159.2, 160, 'Okay maybe', 'okay, maybe'),
  seg(165.8, 167, 'And of the', 'and of the'),
  seg(168.4, 170, 'You be the amount', 'up to the amount', { guess: true }),
  seg(173.8, 177, 'And the dp0 because we need only 0', 'And dp[0] is 0, because we need zero coins for it.', { guess: true }),
  seg(178.6, 179, 'Uh', 'uh'),
  seg(181.2, 182, 'Like it', 'like it'),
  seg(189.4, 201, 'Um okay cool so yeah so we have an array called DP so I will use the dynamic programming to solve this problem the DPI which means you need',
    'Um, okay, cool. So yeah, we have an array called dp, so I will use dynamic programming to solve this problem. dp[i], which means you need'),
  seg(206.2, 217, 'So the the DPI means the smallest number of the coins that add up to exactly I And yeah so we can use dynamic programming Maintain this',
    'So dp[i] means the smallest number of coins that add up to exactly i. And yeah, so we can use dynamic programming to maintain this.'),
  seg(218.4, 242, "And so for the example For example we got the coins of the 15 and the amount would be 27 So dp1 we all know it's one and dp5 is one db10 is one and then we can Uh use Dynamic programming to iterate it on each kind of the amount and then we can see how can we",
    "And so for the example, we got the coins 1, 5, 10 and the amount would be 27. So dp[1], we all know it's one, and dp[5] is one, dp[10] is one, and then we can, uh, use dynamic programming to iterate on each amount, and then we can see how can we"),
  seg(242.6, 247, 'Uh make the you know make the value of the amount', 'uh, make the, you know, make the value of the amount.'),
  seg(255.8, 257, 'Is that okay', 'Is that okay?'),
  seg(265.2, 268, 'What do you mean what I assume', 'What do you mean, what I assume?'),
  seg(282.2, 283, 'because because', 'because, because'),
  seg(285.2, 286, 'Yeah exactly', 'Yeah, exactly.'),
  seg(367.8, 375, 'Yeah I think I finished you can take a look at my code and let me run first',
    'Yeah, I think I finished. You can take a look at my code, and let me run it first.'),
  seg(389.2, 390, 'Um ah', 'um, ah'),
  seg(390.4, 396, 'Yes okay sorry I forgot to return the negative one if there is no', 'Yes, okay, sorry, I forgot to return negative one if there is no'),
  seg(396.6, 399, "No you know yeah you're right", "no, you know, yeah, you're right."),
  seg(460.0, 464, 'Wait can I help me check the line 11th grammar', 'Wait, can you help me check the syntax on line 11?'),
  seg(470.8, 472, '你 的 line', 'Is there something wrong with this line?', { lang: 'mixed', guess: true }),
  seg(473.8, 475, 'And something wrong', "and something's wrong."),
  seg(520.4, 522, 'I think I finished', 'I think I finished.'),
  seg(533.0, 535, 'Yeah we definitely return -1', 'Yeah, we definitely return -1.'),
  // Cleaned: the record has a swear word here.
  seg(544.6, 547, 'Oh no this is so frustrating', 'Oh no, this is so frustrating.'),
];

/**
 * The turns the floor rules give with the estimated times (PROVISIONAL): segment indexes per
 * turn, computed with addressed 1.2 s / complete 2.5 s / dangling-or-filler 4.5 s.
 */
export const EVIDENCE_TURNS: readonly (readonly number[])[] = [
  [0, 1, 2], [3], [4, 5, 6, 7, 8, 9, 10], [11, 12, 13, 14, 15, 16], [17, 18], [19, 20, 21], [22], [23, 24, 25],
  [26], [27], [28, 29], [30], [31, 32, 33], [34], [35, 36], [37], [38], [39],
];

/** The Chinese hold at t≈112–127. The record has no words for it; `sample` is invented for tests. */
export const EVIDENCE_ZH_HOLD = {
  startedAt: 112,
  endedAt: 127,
  sample: { zh: '我想用动态规划，先建一个数组。', en: 'I want to use dynamic programming and first build an array.' },
} as const;

/** The opening line of that session. */
export const EVIDENCE_OPENING = "Hi, thanks for joining. Here's the problem: you have coins of a few given values, as many of each as you like, and a target amount. Find the fewest coins that add up to exactly that amount, or return minus one if it can't be done. Feel free to ask questions, and think out loud as you go.";

// ---- code -------------------------------------------------------------------------------------
// Written as line arrays so the candidate's trailing spaces survive editors that trim whitespace.

export const CODE_V1 = [
  'def coin_change(coins: list[int], amount: int) -> int:',
  '    dp = [999999] * amount ',
  '    dp[0] = 0 ',
  '    for value in coins : ',
  '        dp[value] = 1 ',
  '    for i in range(1,amount + 1) : ',
  '        for value in coins : ',
  '            if value > i : ',
  '                continue ',
  '            dp[i] = min(dp[i] , dp[i - value] + 1)',
  '    return dp[amount]',
].join('\n') + '\n';

export const CODE_V2 = [
  'def coin_change(coins: list[int], amount: int) -> int:',
  '    dp = [999999] * (amount + 1)',
  '    dp[0] = 0 ',
  '    for value in coins : ',
  '        dp[value] = 1 ',
  '    for i in range(1,amount + 1) : ',
  '        for value in coins : ',
  '            if value > i : ',
  '                continue ',
  '            dp[i] = min(dp[i] , dp[i - value] + 1)',
  '    if dp[amount] == 999999 : ',
  '        return -1 ',
  '    return dp[amount]',
].join('\n') + '\n';

/** t=464 ("check the line 11th grammar"): the record has no editor text. Two variants: line 11 parses (12a), line 11 lacks its colon (12b). */
export const CODE_AT_464_PARSES = CODE_V2;
export const CODE_AT_464_NO_COLON = CODE_V2.replace('    if dp[amount] == 999999 : \n', '    if dp[amount] == 999999\n');
export const SYNTAX_AT_464_NO_COLON = { ok: false, line: 11, message: "expected ':'" } as const;

/**
 * Replay-only step: under v0.3 "let me run first" (t=375) does not start the judge. So that the later
 * turns keep their meaning, the replay presses the "I'm done" button at 377 (the judge then gives V1).
 */
export const EVIDENCE_DONE_BUTTON_AT = 377;

// ---- judge results (harness.py on the real tests) -----------------------------------------------

type TestRow = [label: string, kind: JudgeTestResult['kind'], expected: string, got: string | null, error: string | null, edgeId: string | null];

const IDX = 'IndexError: list index out of range';
const IDX_SET = 'IndexError: list assignment index out of range';
const at = (line: number): string => `\n  line ${line}, in coin_change`;
const LARGE = '12 coin values between 101 and 999, amount = 19,997';

function judge(rows: TestRow[]): JudgeResult {
  const tests: JudgeTestResult[] = rows.map(([label, kind, expected, got, error, edgeId], index) => ({
    index, kind, label, expected, got, ok: error === null && got === expected, error, ms: 0, refMs: null, tooSlow: false, edgeId,
  }));
  const fails = tests.filter((t) => !t.ok && t.kind !== 'large');
  const shortestFail = fails.reduce<JudgeTestResult | null>((best, t) => (best === null || t.label.length < best.label.length ? t : best), null);
  const passed = tests.filter((t) => t.ok).length;
  return { passed, total: tests.length, allPassed: passed === tests.length, tooSlow: false, fatal: null, tests, shortestFail, totalMs: 0 };
}

export const JUDGE_V1: JudgeResult = judge([
  ['coins = [1, 5, 10], amount = 27', 'example', '5', null, IDX + at(10), null],
  ['coins = [4, 10], amount = 15', 'example', '-1', null, IDX + at(10), 'impossible'],
  ['coins = [3, 7], amount = 0', 'edge', '0', null, IDX_SET + at(3), 'zero-amount'],
  ['coins = [1, 3, 4], amount = 6', 'edge', '2', null, IDX + at(10), 'greedy-fails'],
  ['coins = [9, 4], amount = 12', 'edge', '3', null, IDX + at(10), 'greedy-fails'],
  ['coins = [5, 10], amount = 3', 'edge', '-1', null, IDX_SET + at(5), 'coin-too-large'],
  ['coins = [2], amount = 3', 'edge', '-1', null, IDX + at(10), 'impossible'],
  ['coins = [7], amount = 28', 'edge', '4', null, IDX + at(10), 'single-coin'],
  ['coins = [8, 3, 11], amount = 6', 'edge', '2', null, IDX_SET + at(5), 'unsorted'],
  ['coins = [5, 1], amount = 4', 'edge', '4', null, IDX_SET + at(5), null],
  ['coins = [2, 5, 10, 1], amount = 18', 'random', '4', null, IDX + at(10), null],
  ['coins = [6, 9, 20], amount = 43', 'random', '-1', null, IDX + at(10), null],
  ['coins = [6, 9, 20], amount = 44', 'random', '4', null, IDX + at(10), null],
  ['coins = [1, 7, 10], amount = 14', 'random', '2', null, IDX + at(10), null],
  [LARGE, 'large', '23', null, IDX + at(10), null],
]);

export const JUDGE_V2: JudgeResult = judge([
  ['coins = [1, 5, 10], amount = 27', 'example', '5', '5', null, null],
  ['coins = [4, 10], amount = 15', 'example', '-1', '-1', null, 'impossible'],
  ['coins = [3, 7], amount = 0', 'edge', '0', null, IDX_SET + at(5), 'zero-amount'],
  ['coins = [1, 3, 4], amount = 6', 'edge', '2', '2', null, 'greedy-fails'],
  ['coins = [9, 4], amount = 12', 'edge', '3', '3', null, 'greedy-fails'],
  ['coins = [5, 10], amount = 3', 'edge', '-1', null, IDX_SET + at(5), 'coin-too-large'],
  ['coins = [2], amount = 3', 'edge', '-1', '-1', null, 'impossible'],
  ['coins = [7], amount = 28', 'edge', '4', '4', null, 'single-coin'],
  ['coins = [8, 3, 11], amount = 6', 'edge', '2', null, IDX_SET + at(5), 'unsorted'],
  ['coins = [5, 1], amount = 4', 'edge', '4', null, IDX_SET + at(5), null],
  ['coins = [2, 5, 10, 1], amount = 18', 'random', '4', '4', null, null],
  ['coins = [6, 9, 20], amount = 43', 'random', '-1', '-1', null, null],
  ['coins = [6, 9, 20], amount = 44', 'random', '4', '4', null, null],
  ['coins = [1, 7, 10], amount = 14', 'random', '2', '2', null, null],
  [LARGE, 'large', '23', '23', null, null],
]);

/** The first failing test's facts, as versions.ts must parse them (CrashInfo.lineText is from the judged code). */
export const CRASH_V1: CrashInfo = { type: 'IndexError', message: 'list index out of range', line: 10, lineText: 'dp[i] = min(dp[i] , dp[i - value] + 1)' };
export const CRASH_V2: CrashInfo = { type: 'IndexError', message: 'list assignment index out of range', line: 5, lineText: 'dp[value] = 1' };

/** What summarizeJudge must produce for v1 and v2 (v0.3 fields included). */
export const SUMMARY_V1: JudgeSummary = {
  passed: 0, total: 15, allPassed: false, tooSlow: false, error: null, crashed: 15,
  shortestFail: { input: 'coins = [2], amount = 3', expected: '-1', got: 'an error', edgeId: 'impossible', crash: CRASH_V1 },
};
export const SUMMARY_V2: JudgeSummary = {
  passed: 11, total: 15, allPassed: false, tooSlow: false, error: null, crashed: 4,
  shortestFail: { input: 'coins = [3, 7], amount = 0', expected: '0', got: 'an error', edgeId: 'zero-amount', crash: CRASH_V2 },
};

/** The segment indexes of the turn that ends with segment `lastSeg`. Throws for a segment that ends no turn. */
export function turnSegments(lastSeg: number): readonly number[] {
  const turn = EVIDENCE_TURNS.find((t) => t[t.length - 1] === lastSeg);
  if (!turn) throw new Error(`segment ${lastSeg} does not end a turn`);
  return turn;
}

/** The turn's text: its segments' `heard` (what hearing gives) or `draft` (what the recogniser wrote), joined with spaces. */
export function turnText(lastSeg: number, which: 'heard' | 'draft'): string {
  return turnSegments(lastSeg).map((i) => EVIDENCE_SEGMENTS[i]?.[which] ?? '').join(' ');
}

/** The turn's language: 'mixed' when any segment is not English. */
export function turnLang(lastSeg: number): TurnLang {
  return turnSegments(lastSeg).some((i) => EVIDENCE_SEGMENTS[i]?.lang !== 'en') ? 'mixed' : 'en';
}

// ---- scripted interviewer replies --------------------------------------------------------------
// What the interviewer model said to some turns, for room fixtures and turn tests. Keyed by the
// turn's last segment index. Built from the measured cloud replies (device-measurements.md).

export const SCRIPTED_REPLIES: Readonly<Record<number, string>> = {
  2: 'There are at most twelve coin values.',
  3: 'The amount is at most 20,000.',
  25: 'That makes sense: `dp[i]` holds the fewest coins for amount i, built from smaller amounts. What would the time and space complexity be?',
  26: 'Yes, the plan works. Take your time with the complexity: how does the work grow with the amount and the number of coins?',
  30: 'Sure, go ahead and run it.',
  33: 'Okay, -1 is expected there, but line 10 raises an IndexError first on coins = [2], amount = 3. How long is `dp` there, and which index on that line reaches past its end?',
  34: 'Line 11, `if dp[amount] == 999999 :`, parses fine. What do you think caused the IndexError on line 10 in the last run?',
  38: 'What happens on line 5 when the amount is zero?',
  39: "That's okay, you're close. Take a moment.",
};

/** The scripted reply to the turn ending with segment `lastSeg`, or null when there is none. */
export function scriptedReply(lastSeg: number): string | null {
  return SCRIPTED_REPLIES[lastSeg] ?? null;
}
