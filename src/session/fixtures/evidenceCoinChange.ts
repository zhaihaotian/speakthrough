// The owner's real spoken session of 2026-11-24 (coin-change), cleaned, as replay data for the v0.3
// acceptance tests (docs/briefs/iter2/acceptance.md). Cleaned means: no profanity verbatim (one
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

import { FILLER_WORDS } from '@/contracts';
import type {
  ApproachMatch, BrainEngine, BrainIntent, BrainTurn, BrainVerdict, CrashInfo, JudgeResult, JudgeSummary, JudgeTestResult,
  PendingAsk, TurnLang, UtteranceCategory, UtteranceInfo,
} from '@/contracts';

export const EVIDENCE_PROBLEM_ID = 'coin-change';
export const EVIDENCE_STYLE = { format: 'practice', strictness: 'strict', allowRun: true } as const;
/** The session had "I'm wearing headphones" ticked and cloud mode not accepted (everything ran on Nano). */
export const EVIDENCE_SETUP = { headphones: true, cloudModeAccepted: false, voice: 'cloud' } as const;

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

/** Iteration 1's interviewer lines (the defects), for context and for the brain's `recent`. */
export const EVIDENCE_INTERVIEWER_ITER1: readonly { t: number; move: string; text: string }[] = [
  { t: 0, move: 'opening', text: "Hi, thanks for joining. Here's the problem: you have coins of a few given values, as many of each as you like, and a target amount. Find the fewest coins that add up to exactly that amount, or return minus one if it can't be done. Feel free to ask questions, and think out loud as you go." },
  { t: 45, move: 'answer', text: 'Good question. Assume there are at most 12 coin values.' },
  { t: 69, move: 'answer', text: 'Good question. Assume the amount is at most 20,000.' },
  { t: 179, move: 'askApproachFirst', text: 'Okay, before you code, can you walk me through your approach?' },
  { t: 258, move: 'answer', text: "That's up to you. Tell me what you'd assume." },
  { t: 269, move: 'answer', text: "Good question. Assume you'd assume that the amount is always a non-negative integer." },
  { t: 377, move: 'askFailingInput', text: 'Let\'s try one input. What does your code return for coins = [2], amount = 3?' },
  { t: 465, move: 'answer', text: 'What do you think? Walk me through your reasoning.' },
  { t: 523, move: 'askFailingInput', text: "Let's try one input. What does your code return for coins = [3, 7], amount = 0?" },
  { t: 558, move: 'selfAssess', text: "Okay, let's stop here. How do you think it went?" },
];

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

/** Code events of the replay (seconds). 174: first substantial code (iteration 1 asked for the approach here). */
export const EVIDENCE_CODE_EVENTS: readonly { at: number; code: string | null; note: string }[] = [
  { at: 174, code: null, note: 'first substantial code: text not recorded' },
  { at: 375, code: CODE_V1, note: 'v1, judged at 377' },
  { at: 464, code: CODE_AT_464_PARSES, note: 'v2 lines before its judge (variant: CODE_AT_464_NO_COLON)' },
  { at: 522, code: CODE_V2, note: 'v2, judged at 523' },
];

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

// ---- layer 1: what the cue rules must give for each turn ----------------------------------------
// The ONE source of `CandidateTurn.info` for tests: the policy builds track-R and track-S turns from
// it, the AI package asserts that its cue rules (classifyUtterance + classifyApproach, ruleOnly)
// give exactly these fields on both texts of the turn, and the session's tests script its classify
// with it. Keyed by the turn's last segment index (EVIDENCE_TURNS).

interface Layer1Row {
  category: UtteranceCategory;
  also?: UtteranceCategory[];
  approach?: ApproachMatch;
  edgeIds?: string[];
  /** false: no expectation for the draft text (Chinese in the draft: the Translator path decides the text). */
  draft?: false;
}

const DP_TABLE: ApproachMatch = { id: 'dp-table', quality: 'optimal' };

export const LAYER1: Readonly<Record<number, Layer1Row>> = {
  2: { category: 'question' },
  3: { category: 'question' },
  10: { category: 'thinking' },
  16: { category: 'thinking' },
  18: { category: 'thinking' },
  21: { category: 'thinking' },
  22: { category: 'approach', approach: DP_TABLE },
  25: { category: 'approach', also: ['tracing'], approach: DP_TABLE },
  26: { category: 'checkIdea' },
  27: { category: 'clarifyLast' },
  29: { category: 'smallTalk' },
  30: { category: 'willRun' },
  33: { category: 'answer', edgeIds: ['impossible'] },
  34: { category: 'codeQuestion' },
  36: { category: 'codeQuestion', draft: false },
  37: { category: 'done' },
  38: { category: 'answer' },
  39: { category: 'thinking' },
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

/**
 * The layer-1 classification (`CandidateTurn.info`) of a turn's heard text (track S) or draft
 * (track R). null for the draft of a Chinese turn (no expectation: see Layer1Row.draft).
 */
export function layer1Info(lastSeg: number, which: 'heard' | 'draft'): UtteranceInfo | null {
  const row = LAYER1[lastSeg];
  if (!row) throw new Error(`no layer-1 row for turn ${lastSeg}`);
  if (which === 'draft' && row.draft === false) return null;
  return {
    text: turnText(lastSeg, which), category: row.category, also: row.also ?? [], approach: row.approach ?? null,
    time: null, space: null, edgeIds: row.edgeIds ?? [],
  };
}

/**
 * A filler-only segment heard as a turn of its own ("Um ah" before a pause, item 10): its text and
 * the cue rules' reading (filler-only → smallTalk, no side effects). Throws for a segment that is
 * not filler-only.
 */
export function fillerTurn(seg: number, which: 'heard' | 'draft'): { text: string; info: UtteranceInfo } {
  const text = EVIDENCE_SEGMENTS[seg]?.[which] ?? '';
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length === 0 || !words.every((w) => FILLER_WORDS.includes(w))) throw new Error(`segment ${seg} is not filler-only`);
  return { text, info: { text, category: 'smallTalk', also: [], approach: null, time: null, space: null, edgeIds: [] } };
}

// ---- scripted brain outputs (track S) --------------------------------------------------------------
// Complete BrainVerdicts, as the AI layer would hand them over after its content guards. The
// classification fields equal LAYER1 (the brain agrees with layer 1 on these turns). Turns not
// listed: the brain is NOT called or missed (brain = null), so the policy answers from layer 1.
// Built from the measured cloud replies (device-measurements.md) where one exists. Turn 34 and 36
// differ by the code at t=464: CODE_AT_464_PARSES (12a) or CODE_AT_464_NO_COLON (12b).

type ScriptedReply = Pick<BrainVerdict, 'act' | 'say' | 'intent' | 'answersPending'> & { answerValue?: string; lineRefs?: number[] };

function verdict(lastSeg: number, reply: ScriptedReply): BrainVerdict {
  const info = layer1Info(lastSeg, 'heard');
  if (!info) throw new Error(`no layer-1 info for turn ${lastSeg}`);
  return {
    heard: info.text, kind: info.category, also: info.also, answersPending: reply.answersPending, approach: info.approach,
    time: info.time, space: info.space, edgeIds: info.edgeIds, answerValue: reply.answerValue ?? null,
    lineRefs: reply.lineRefs ?? [], act: reply.act, say: reply.say, intent: reply.intent, guardNote: null,
  };
}

const reply = (say: string, intent: BrainIntent, extra: Partial<ScriptedReply> = {}): ScriptedReply =>
  ({ act: 'reply', say, intent, answersPending: false, ...extra });

/** Keyed by the turn's last segment index; the CODE_AT_464_PARSES variant for turns 34 and 36. */
export const SCRIPTED_BRAIN: Readonly<Record<number, BrainVerdict>> = {
  2: verdict(2, reply('There are at most twelve coin values.', 'answer')),
  3: verdict(3, reply('The amount is at most 20,000.', 'answer')),
  // Mid-explanation (ends "which means you need"): the brain classifies and stays silent.
  22: verdict(22, { act: 'silent', say: null, intent: null, answersPending: false }),
  25: verdict(25, reply('That makes sense: dp[i] holds the fewest coins for amount i, built from smaller amounts. What would the time and space complexity be?', 'confirm')),
  26: verdict(26, reply('Yes, the plan works. Take your time with the complexity: how does the work grow with the amount and the number of coins?', 'confirm')),
  30: verdict(30, reply('Sure, go ahead and run it.', 'ack')),
  // ACC-M2 (decision 5): no fact says which subscript overflowed, so the question names none.
  33: verdict(33, reply('Okay, -1 is expected there, but line 10 raises an IndexError first on coins = [2], amount = 3. How long is `dp` there, and which index on that line reaches past its end?', 'probe', { answersPending: true, answerValue: '-1' })),
  34: verdict(34, reply('Line 11, `if dp[amount] == 999999 :`, parses fine. What do you think caused the IndexError on line 10 in the last run?', 'answerCode', { lineRefs: [11] })),
  36: verdict(36, reply('Line 11 parses, so the syntax is fine. Which part are you unsure about?', 'answerCode')),
  // ACC-m12: a question, not a command (rule 10).
  38: verdict(38, reply('What happens on line 5 when the amount is zero?', 'probe', { answersPending: true, answerValue: '-1' })),
  39: verdict(39, reply("That's okay, you're close. Take a moment.", 'encourage')),
};

/** Overrides for CODE_AT_464_NO_COLON (12b): the reply names the line and Python's message. */
export const SCRIPTED_BRAIN_NO_COLON: Readonly<Record<number, BrainVerdict>> = {
  34: verdict(34, reply("Line 11, `if dp[amount] == 999999`, does not parse: Python says expected ':'. What does that line need?", 'answerCode', { lineRefs: [11] })),
  36: verdict(36, reply("Line 11 still does not parse: Python says expected ':'. Which part of it are you unsure about?", 'answerCode')),
};

/**
 * THE track-S brain for policy and session tests: the scripted BrainTurn for the turn ending with
 * segment `lastSeg`, or null when the turn is not scripted (the brain was not called or missed).
 */
export function scriptedBrainTurn(
  lastSeg: number,
  opts: { code?: 'parses' | 'noColon'; engine?: BrainEngine; latencyMs?: number } = {},
): BrainTurn | null {
  const v = (opts.code === 'noColon' ? SCRIPTED_BRAIN_NO_COLON[lastSeg] : undefined) ?? SCRIPTED_BRAIN[lastSeg];
  return v ? { verdict: v, engine: opts.engine ?? 'cloud', latencyMs: opts.latencyMs ?? 1200 } : null;
}

// ---- acceptance: expected observable behaviour per item ---------------------------------------

export type PackageId = 'policy' | 'session' | 'ai' | 'speech' | 'runner' | 'room-ui' | 'setup-ui' | 'lead';

export interface AcceptanceItem {
  id: string;
  /** Each owner tests the part its brief names; 'lead' runs the whole item in the integration replay (real policy + real session). */
  /** Segment indexes (or a time window) the item is about. */
  segments: readonly number[];
  owners: readonly PackageId[];
  /** Deterministic: must pass identically with scripted model outputs and with the rule-only client. */
  deterministic: boolean;
  /** Pending ask when the turn arrives, if the item needs one. */
  pending?: PendingAsk;
  then: string;
  /** The interviewer's words in reply to the item's turn (all its lines joined) match EVERY pattern. */
  sayMatches?: readonly RegExp[];
  /** ...and NONE of these. */
  sayNever?: readonly RegExp[];
}

const NEVER_RETURN = /what does your code return/i;
const AGREE = /\b(yes|right|correct|exactly|wrong)\b/i;

export const ACCEPTANCE: readonly AcceptanceItem[] = [
  { id: '1', segments: [0, 1, 2], owners: ['session', 'ai', 'policy', 'lead'], deterministic: false, then: 'One candidate line (heard "coins", draft kept as heardAs). A reply within 4 s of the close; scripted track names 12 coin values. No coach tip mentioning "consents".', sayMatches: [/12|twelve/] },
  { id: '2', segments: [4, 5, 6, 7, 8, 9, 10], owners: ['session', 'policy', 'lead'], deterministic: true, then: 'At most 3 candidate lines, zero interviewer lines, zero askChips.' },
  { id: '3', segments: [], owners: ['session', 'speech'], deterministic: true, then: 'Chinese hold 112–127: no "English help is not available" line; a how-to-say card with the English (hearTurn zhHold, or the Translator when ready); the Chinese is never dropped.' },
  { id: '4', segments: [19, 20, 21], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'Code arrives at 174 while a turn is open: nothing is said while it is open; askApproachFirst only after the close and 2.5 s of quiet; a fragment finished before the question\'s playback ended never answers it.' },
  { id: '5', segments: [22, 23, 24, 25], owners: ['policy'], deterministic: true, pending: 'approach', then: 'Checklist approach ticked by the candidate (dp-table). A spoken reaction plus the next goal (complexity); never "walk me through" again.' },
  { id: '6', segments: [26], owners: ['policy', 'ai'], deterministic: true, then: 'Acknowledges the plan and asks for complexity (or go ahead if covered).', sayNever: [/up to you/i, /\bassume\b/i, /what do you think/i] },
  { id: '7', segments: [27], owners: ['policy', 'ai'], deterministic: true, then: 'Repeats or rephrases its previous line (rate ≤ 0.85); answerClarification is never called.', sayNever: [/assume you'd assume/i] },
  { id: '8', segments: [30], owners: ['policy', 'ai'], deterministic: true, then: 'No judge. "Sure, go ahead and run it." or a variant.', sayMatches: [/run it|go ahead/i] },
  { id: '9', segments: [], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'After the judge of V1: names coins = [2], amount = 3, an IndexError and line 10, and asks a question.', sayMatches: [/coins = \[2\], amount = 3/], sayNever: [NEVER_RETURN, /amount \+ 1/] },
  { id: '10', segments: [31], owners: ['policy', 'session', 'lead'], deterministic: true, pending: 'failingInput', then: 'A filler-only turn ("Um ah" alone, then silence): pending unchanged, no checklist note, silent. (In the record it merges with the next segments into one turn; test it alone too.)' },
  { id: '11', segments: [31, 32, 33], owners: ['policy'], deterministic: true, pending: 'failingInput', then: 'Acknowledges the -1 and points back at the crash on line 10 with a question. No "wrong", no fix.', sayMatches: [/line 10|IndexError|crash/i], sayNever: [/\bwrong\b/i, /amount \+ 1/] },
  { id: '12a', segments: [34], owners: ['policy', 'session', 'runner', 'lead'], deterministic: true, then: 'Names line 11 as it is in the editor now and says Python parses it.', sayMatches: [/line 11/i], sayNever: [/walk me through your reasoning/i] },
  { id: '12b', segments: [34], owners: ['policy', 'session', 'runner', 'lead'], deterministic: true, then: 'With CODE_AT_464_NO_COLON: "Python stops at line 11: expected \':\'" or equivalent, from runner.check.', sayMatches: [/line 11/i, /expected ':'|colon/i] },
  { id: '13', segments: [35, 36], owners: ['session', 'policy', 'ai', 'lead'], deterministic: false, then: 'No English "unsure" line with an askChip. The line shows the English meaning with a "said in Chinese" tag; a coach card; the interviewer replies about the code (line 11, or asks which part).' },
  { id: '14', segments: [37], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'After the judge of V2: names coins = [3, 7], amount = 0, line 5, a crash, and progress (11 of 15). Wording differs from item 9.', sayMatches: [/amount = 0/, /line 5/i, /11/], sayNever: [NEVER_RETURN] },
  { id: '15', segments: [38], owners: ['policy'], deterministic: true, pending: 'failingInput', then: 'Asks about amount 0 and/or line 5; never agrees.', sayMatches: [/amount (is )?(0|zero)|line 5/i], sayNever: [AGREE] },
  { id: '16', segments: [39], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'At most one short encouragement per 180 s; no coach tip on it; the interview continues.' },
  { id: '17', segments: [], owners: ['policy', 'session', 'lead'], deterministic: true, then: 'Whole replay: addressed or pending-answer turns with no reply = 0; interviewer lines during unaddressed thinking turns = 0; no two identical interviewer lines; checklist ends with approach, verify and edgeCases.' },
];
