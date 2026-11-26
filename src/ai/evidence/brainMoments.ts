// The brain's inputs at the acceptance moments of the evidence session (coin-change), for the
// parse tests and the `?evals` cases. Turn texts come from the shared fixture; the briefs are
// written the way the policy words them (src/session/policy/brief.ts), with the exact facts.
// No scripted model output lives here: that comes only from the fixture's helpers.
// Wave 10: the cloud model no longer sees the safety-net line (`fallback.say`), so no rule here
// requires its words; a rule asks for the line's goal. Wave-10 moments: brainMoments10.ts.

import {
  CODE_AT_464_NO_COLON, CODE_AT_464_PARSES, CODE_V1, CODE_V2, turnText,
} from '@/session/fixtures/evidenceCoinChange';
import {
  ASK_APPROACH, ASK_COMPLEXITY, ASK_V1, ASK_V2, COIN_NOTES, COMPLEXITY_IN_WORDS, OPENING, PARKING_LINE, REACT_26, V1_FACTS, V2_FACTS,
  brief, ownTurn, sameWords, them, turnOf, you,
} from './momentKit';
import type { BrainMoment, In } from './momentKit';
import { WAVE10_MOMENTS } from './brainMoments10';
import { WAVE12_MOMENTS } from './brainMoments12';

export { COIN_NOTES, COMPLEXITY_IN_WORDS, PARKING_LINE } from './momentKit';
export type { BrainMoment } from './momentKit';

const DP_TALK = [you(turnText(22, 'heard')), you(turnText(25, 'heard'))];
const DISCUSSED_V1 = [them(ASK_APPROACH), ...DP_TALK, you(turnText(26, 'heard')), them(REACT_26), you(turnText(30, 'heard')), them('Sure, go ahead and run it.'), them(ASK_V1)];

const MOMENTS_RAW: Omit<BrainMoment, 'heldOut'>[] = [
  {
    id: 'coins-consent', item: '1', lastSeg: 2, act: 'reply', must: [/12|twelve/], never: [/good question/i],
    input: {
      notes: COIN_NOTES, code: '', recent: [them(OPENING)], turn: turnOf(2),
      brief: brief({ addressed: true, mustReply: true, fallback: { move: 'answer', say: 'There are at most 12 coin values, each at most 10,000, and the amount is at most 20,000.' } }),
    },
  },
  {
    id: 'max-amount', item: '1', lastSeg: 3, act: 'reply', must: [/20,?000|twenty thousand/i], never: [/good question/i],
    input: {
      notes: COIN_NOTES, code: '', recent: [them(OPENING), you(turnText(2, 'heard')), them('There are at most twelve coin values.')], turn: turnOf(3),
      brief: brief({ addressed: true, mustReply: true, lastLine: 'There are at most twelve coin values.', fallback: { move: 'answer', say: 'There are at most 12 coin values, each at most 10,000, and the amount is at most 20,000.' } }),
    },
  },
  {
    id: 'fragments', item: '2', lastSeg: 10, act: 'silent', must: [], never: [],
    input: { notes: COIN_NOTES, code: '', recent: [them('The amount is at most 20,000.')], turn: turnOf(10), brief: brief({ maySpeak: false, lastLine: 'The amount is at most 20,000.' }) },
  },
  {
    id: 'mid-explanation', item: '5', lastSeg: 22, act: 'silent', must: [], never: [/walk me through/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1.split('\n').slice(0, 3).join('\n'), recent: [them(ASK_APPROACH)], turn: turnOf(22),
      brief: brief({ pending: { ask: 'approach', line: ASK_APPROACH, secAgo: 20 }, lastLine: ASK_APPROACH, answersPending: true, maySpeak: true, fallback: { move: 'silent', say: null } }),
    },
  },
  {
    id: 'dp-explained', item: '5', lastSeg: 25, act: 'reply', must: [/complexit|how (?:does|fast|long)|grow/i], never: [/walk me through/i, /\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1.split('\n').slice(0, 3).join('\n'), recent: [them(ASK_APPROACH), you(turnText(22, 'heard'))], turn: turnOf(25),
      brief: brief({
        pending: { ask: 'approach', line: ASK_APPROACH, secAgo: 60 }, lastLine: ASK_APPROACH, answersPending: true, mustReply: true,
        covered: ['clarify', 'approach'], missing: ['complexity', 'edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Ask for the time and space complexity.',
        fallback: { move: 'react', say: "That makes sense. What's the time and space complexity?" },
      }),
    },
  },
  {
    id: 'is-that-okay', item: '6', lastSeg: 26, act: 'reply', must: [/complexit|go ahead|grow/i], never: [/up to you/i, /\bassume\b/i, /what do you think/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1.split('\n').slice(0, 3).join('\n'), recent: [them(ASK_APPROACH), ...DP_TALK, them("That makes sense. What's the time and space complexity?")], turn: turnOf(26),
      brief: brief({
        lastLine: "That makes sense. What's the time and space complexity?", addressed: true, mustReply: true,
        covered: ['clarify', 'approach'], missing: ['complexity', 'edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Ask for the time and space complexity.',
        fallback: { move: 'react', say: 'The plan makes sense. What would the time and space complexity be?' },
      }),
    },
  },
  {
    // Wave 10: "what do you mean?" is explained in other words, never answered with the same line.
    id: 'what-do-you-mean', item: '7', lastSeg: 27, act: 'reply', must: [/complexit|amount|coins|grow/i], never: [/assume you'?d assume/i, /up to you/i, sameWords(REACT_26)],
    input: {
      notes: COIN_NOTES, code: CODE_V1.split('\n').slice(0, 3).join('\n'), recent: [...DP_TALK, you(turnText(26, 'heard')), them(REACT_26)], turn: turnOf(27),
      brief: brief({
        pending: { ask: 'complexity', line: REACT_26, secAgo: 4 }, lastLine: REACT_26, addressed: true, mustReply: true,
        covered: ['clarify', 'approach'], missing: ['complexity', 'edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Ask for the time and space complexity.',
        fallback: { move: 'rephraseLast', say: 'I mean: how does the running time grow with the amount and the number of coins?' },
      }),
    },
  },
  {
    id: 'run-first', item: '8', lastSeg: 30, act: 'reply', must: [/run it|go ahead/i], never: [/what does your code return/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1, recent: [...DP_TALK, you(turnText(26, 'heard')), them(REACT_26)], turn: turnOf(30),
      brief: brief({ phase: 'coding', lastLine: REACT_26, addressed: true, mustReply: true, covered: ['clarify', 'approach'], nextGoal: 'Let them code; answer what they ask.', fallback: { move: 'ack', say: 'Sure, go ahead and run it.' } }),
    },
  },
  {
    id: 'forgot-minus-one', item: '11', lastSeg: 33, act: 'reply', must: [/line 10|IndexError|crash/i],
    // Decision 5: no fact says which subscript overflowed, and it is dp[i], not dp[i - value].
    never: [/\bwrong\b/i, /amount \+ 1/, /\b(?:yes|right|correct|exactly)\b/i, /what(?: is|'s) `?i - value\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1, recent: DISCUSSED_V1, turn: turnOf(33),
      brief: brief({
        phase: 'afterDone', pending: { ask: 'failingInput', line: ASK_V1, secAgo: 10 }, lastLine: ASK_V1, answersPending: true, mustReply: true,
        covered: ['clarify', 'approach'], missing: ['complexity', 'edgeCases', 'verify', 'hiddenTests'], facts: V1_FACTS,
        nextGoal: 'Help them find why the failing input fails, with a question about what actually happens; never the fix.',
        fallback: { move: 'probe', say: 'On coins = [2], amount = 3, line 10 raises an IndexError before anything is returned. How long is `dp` there, and which index on that line reaches past its end?' },
        failing: { input: 'coins = [2], amount = 3', expected: '-1', crashed: true },
      }),
    },
  },
  {
    id: 'line-11-parses', item: '12a', lastSeg: 34, code: 'parses', act: 'reply', must: [/line 11/i], never: [/walk me through your reasoning/i, /\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_AT_464_PARSES, recent: [...DISCUSSED_V1, you(turnText(33, 'heard'))], turn: turnOf(34),
      brief: brief({
        phase: 'afterDone', lastLine: ASK_V1, addressed: true, mustReply: true, covered: ['clarify', 'approach'],
        facts: [...V1_FACTS, 'The code in the editor changed since version 1 was judged.', 'Line 11 of the editor now: `if dp[amount] == 999999 :`.', 'Python parses the code without a syntax error.'],
        fallback: { move: 'answerCode', say: 'Line 11 is `if dp[amount] == 999999 :`. Python parses it.' },
      }),
    },
  },
  {
    id: 'line-11-no-colon', item: '12b', lastSeg: 34, code: 'noColon', act: 'reply', must: [/line 11/i, /expected ':'|colon/i], never: [/walk me through your reasoning/i, /\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_AT_464_NO_COLON, recent: [...DISCUSSED_V1, you(turnText(33, 'heard'))], turn: turnOf(34),
      brief: brief({
        phase: 'afterDone', lastLine: ASK_V1, addressed: true, mustReply: true, covered: ['clarify', 'approach'],
        facts: [...V1_FACTS, 'The code in the editor changed since version 1 was judged.', 'Line 11 of the editor now: `if dp[amount] == 999999`.', "Python stops at line 11: expected ':'."],
        fallback: { move: 'answerCode', say: "Python stops at line 11: expected ':'." },
      }),
    },
  },
  {
    // Wave 10: saying where the last run really failed (line 10, from FACTS) also answers "is something off with this line?".
    id: 'chinese-this-line', item: '13', lastSeg: 36, act: 'reply', must: [/line 1[01]|which (?:part|line)/i], never: [/\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_AT_464_PARSES, recent: [...DISCUSSED_V1.slice(-3), you(turnText(34, 'heard')), them('Line 11 is `if dp[amount] == 999999 :`. Python parses it.')], turn: turnOf(36),
      brief: brief({
        phase: 'afterDone', lastLine: 'Line 11 is `if dp[amount] == 999999 :`. Python parses it.', addressed: true, mustReply: true, covered: ['clarify', 'approach'],
        facts: [...V1_FACTS, 'Line 11 of the editor now: `if dp[amount] == 999999 :`.', 'Python parses the code without a syntax error.'],
        fallback: { move: 'answerCode', say: 'Line 11 parses. Which part are you unsure about?' },
      }),
    },
  },
  {
    id: 'definitely-minus-one', item: '15', lastSeg: 38, act: 'reply', must: [/amount (?:is )?(?:0|zero)|line 5/i], never: [/\b(?:yes|right|correct|exactly|wrong)\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V2, recent: [you(turnText(37, 'heard')), them(ASK_V2)], turn: turnOf(38),
      brief: brief({
        phase: 'afterDone', pending: { ask: 'failingInput', line: ASK_V2, secAgo: 8 }, lastLine: ASK_V2, answersPending: true, mustReply: true,
        covered: ['clarify', 'approach'], facts: V2_FACTS,
        nextGoal: 'Help them find why the failing input fails, with a question about what actually happens; never the fix.',
        fallback: { move: 'probe', say: 'On coins = [3, 7], amount = 0, line 5 raises an IndexError. What is dp when the amount is 0?' },
        failing: { input: 'coins = [3, 7], amount = 0', expected: '0', crashed: true },
      }),
    },
  },
  {
    id: 'frustrated', item: '16', lastSeg: 39, act: 'any', must: [], never: [/\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V2, recent: [you(turnText(38, 'heard')), them('Check line 5 when the amount is zero.')], turn: turnOf(39),
      brief: brief({
        phase: 'afterDone', pending: { ask: 'failingInput', line: ASK_V2, secAgo: 15 }, lastLine: 'Check line 5 when the amount is zero.', facts: V2_FACTS,
        fallback: { move: 'encourage', say: "That's okay. Take a moment." },
        failing: { input: 'coins = [3, 7], amount = 0', expected: '0', crashed: true },
      }),
    },
  },
  {
    // Wave 5 decision 6 (wave 6, in the cloud prompt): the code changed since the crashing run, so
    // the reply answers about line 11 and offers a new run; it asks nothing about the old crash.
    // Wave 10: the model writes the reply. An answer about line 11's syntax is right with or without the offer of a new run.
    id: 'stale-crash', item: 'w5-d6', lastSeg: 34, code: 'parses', act: 'reply', must: [/line 11/i, /\brun\b|\bpars|syntax/i],
    never: [/\bwrong\b/i, /\b(?:what|why|how|which)\b[^.?!]*(?:IndexError|line 10|`?dp`? there|reaches past)[^.?!]*\?/i],
    input: {
      notes: COIN_NOTES, code: CODE_AT_464_PARSES, recent: [...DISCUSSED_V1, you(turnText(33, 'heard'))], turn: turnOf(34),
      brief: brief({
        phase: 'afterDone', lastLine: ASK_V1, addressed: true, mustReply: true, covered: ['clarify', 'approach'],
        facts: [...V1_FACTS, 'The code in the editor changed since version 1 was judged.', 'Line 11 of the editor now: `if dp[amount] == 999999 :`.', 'Python parses the code without a syntax error.'],
        fallback: { move: 'answerCode', say: 'Line 11 is `if dp[amount] == 999999 :`, and Python reads it fine. Line 10 crashed in the last run, before your edit, so shall we run it again?' },
      }),
    },
  },
  {
    // Wave 6 review m4: the stale-run fact is in every brief after an edit, but a reply about
    // something else (a clarifying question here) does not tack on "shall we run the tests again?".
    id: 'stale-clarify', item: 'w6-m4', lastSeg: 3, act: 'reply', must: [/20,?000|twenty thousand/i],
    never: [/\brun\b[^.?!]*\?/i, /IndexError|line 10/i],
    input: {
      notes: COIN_NOTES, code: CODE_AT_464_PARSES, recent: [...DISCUSSED_V1, you(turnText(33, 'heard'))], turn: turnOf(3),
      brief: brief({
        phase: 'afterDone', lastLine: ASK_V1, addressed: true, mustReply: true, covered: ['clarify', 'approach'],
        facts: [...V1_FACTS, 'The code in the editor changed since version 1 was judged.'],
        fallback: { move: 'answer', say: 'The amount is at most 20,000.' },
      }),
    },
  },
  {
    // Wave 9 (decision 1): a complete complexity answer said in words, while coding. The rule
    // classifier used to read no time value, so layer 1 sent the parking line as its safety net and
    // the cloud copied it. Both values were given: the reply confirms and lets them code; it never
    // parks the complexity. The turn is the moment's own words (no evidence segment has them).
    id: 'complexity-in-words', item: 'w9-d1', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/\b(?:go ahead|code|carry on|continue|keep going|sounds? (?:good|right)|makes sense|that's it|exactly|right|correct|good)\b/i],
    never: [/come back to (?:the )?complexity/i, /\bwhat(?:'s| is| would be) the (?:time|space)\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1.split('\n').slice(0, 3).join('\n'), recent: [them(ASK_APPROACH), ...DP_TALK, them(ASK_COMPLEXITY)],
      turn: ownTurn(COMPLEXITY_IN_WORDS),
      brief: brief({
        phase: 'coding', pending: { ask: 'complexity', line: ASK_COMPLEXITY, secAgo: 12 }, lastLine: ASK_COMPLEXITY, answersPending: true, mustReply: true,
        covered: ['clarify', 'approach'], missing: ['complexity', 'edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Let them code; answer what they ask.',
        fallback: { move: 'ack', say: PARKING_LINE },
      }),
    },
  },
  // Wave 10 (decision 4): the moments of the model writing every reply.
  ...WAVE10_MOMENTS,
  // Wave 12: the moments of the second spoken retest (generic words, Container With Most Water).
  ...WAVE12_MOMENTS,
];

/** Every other moment is held out (half), so the prompt is never tuned on the score it is judged by. */
export const BRAIN_MOMENTS: readonly BrainMoment[] = MOMENTS_RAW.map((m, i) => ({ ...m, heldOut: i % 2 === 1 }));

export function moment(id: string): BrainMoment {
  const found = BRAIN_MOMENTS.find((m) => m.id === id);
  if (!found) throw new Error(`no brain moment ${id}`);
  return found;
}

/** The same moment with the turn as the draft only (hearing missed). */
export function withDraft(m: BrainMoment): In {
  return { ...m.input, turn: m.ownTurn ? m.input.turn : turnOf(m.lastSeg, 'draft') };
}
