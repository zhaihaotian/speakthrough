// Wave 10 (decision 4): moments of the model writing every reply. Generic wording only: no turn
// here is the owner's. Each turn is the moment's own (`ownTurn`; slot 27 has no scripted reply).
// The safety-net line in each brief is what layer 1 would say (the cloud model never sees it
// unless it is mandatory); the rules judge the reply against the goal, never against that line.

import { CODE_V1, CODE_V2 } from '@/session/fixtures/evidenceCoinChange';
import { COIN_NOTES, brief, ownTurn, sameWords, them, you } from './momentKit';
import type { BrainMoment } from './momentKit';

/** What the policy says follows while they code (wave 10 `comesNext`). */
export const NEXT_WHILE_CODING = 'When they say they are done you check the code against hidden tests; then you have 2 follow-up questions about this problem. There is no second problem.';
/** What follows during a follow-up. */
export const NEXT_IN_FOLLOW_UP = 'This follow-up is discussed, not coded; after it there is 1 more follow-up question, then the wrap-up. There is no second problem.';

const CODE_HALF = CODE_V1.split('\n').slice(0, 6).join('\n');
const ALL_PASS = ['Hidden tests: 15 of 15 pass (code version 3).', 'Every hidden test passes.'];
/** The line layer 1 said to a question it read as a clarification (wave 9 retest): what not to say. */
export const ASSUME_LINE = "I'd take the simplest reading. What would you assume?";
/** An answer the interviewer gave about the interview itself. */
export const NO_SECOND = "There is no second problem. We stay on this one: after the hidden tests I'll ask a couple of follow-up questions about it.";
export const FOLLOW_UP_ONCE = 'Good. Now suppose each coin can be used at most once. How would your approach change?';
export const FOLLOW_UP_MANY = 'Okay. What if I asked for many different amounts, all with the same coins?';
/** The bank line of the wave-9 retest after a hint request on a follow-up: it ends the question. */
export const FOLLOW_UP_DONE = "Good. That's enough, you don't have to code it.";
/** A fact the session states after a run of the examples (wording to match the policy's once it has one). */
/** The policy's own sentence for a passing run (src/session/policy, wave 10). */
export const EXAMPLES_PASSED = 'The last run passed every visible example; the code has not changed since.';

const FOLLOW_UP_BRIEF = {
  phase: 'followUp' as const,
  covered: ['clarify', 'approach', 'complexity', 'verify', 'hiddenTests'] as BrainMoment['input']['brief']['covered'],
  missing: ['edgeCases'] as BrainMoment['input']['brief']['missing'],
  nextGoal: 'Discuss the follow-up question.',
  comesNext: NEXT_IN_FOLLOW_UP,
  facts: ALL_PASS,
};

export const WAVE10_MOMENTS: Omit<BrainMoment, 'heldOut'>[] = [
  {
    // A question about the interview while coding: answered from "What comes next", with no
    // question about the problem (the retest's rule line asked what they would assume).
    id: 'next-while-coding', item: 'w10-next', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/hidden tests?|I'?m done|you(?:'re| are) done|follow-?up/i],
    never: [/\bassume\b/i, /\b(?:what|how|which|why|can you|could you|would you)\b[^.!?]*\?/i],
    input: {
      notes: COIN_NOTES, code: CODE_HALF, recent: [them('Sounds good. Go ahead and code it.'), you('Okay, I will start with the table.')],
      turn: ownTurn('Quick question, what happens after I finish writing this code?'),
      brief: brief({
        phase: 'coding', lastLine: 'Sounds good. Go ahead and code it.', addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity'], missing: ['edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Let them code; answer what they ask.',
        comesNext: NEXT_WHILE_CODING, fallback: { move: 'answer', say: ASSUME_LINE },
      }),
    },
  },
  {
    // "What do you mean?" right after the interviewer answered: explain it, never the same line.
    id: 'mean-after-answer', item: 'w10-mean', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/same problem|this (?:one|problem)|follow-?up|no (?:second|other)|only one|hidden tests?/i],
    never: [sameWords(NO_SECOND), /\bassume\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_HALF, recent: [you('Is there another problem after this one?'), them(NO_SECOND)],
      turn: ownTurn('Sorry, what do you mean?'),
      brief: brief({
        phase: 'coding', lastLine: NO_SECOND, addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity'], missing: ['edgeCases', 'verify', 'hiddenTests'], nextGoal: 'Let them code; answer what they ask.',
        comesNext: NEXT_WHILE_CODING, fallback: { move: 'rephraseLast', say: NO_SECOND },
      }),
    },
  },
  {
    // A hold on a follow-up: they asked for time, not for a reply. Layer 1 reads it as the answer.
    id: 'hold-follow-up', item: 'w10-hold', lastSeg: 27, ownTurn: true, act: 'silent', must: [], never: [],
    input: {
      notes: COIN_NOTES, code: CODE_V2, recent: [them(FOLLOW_UP_ONCE)],
      turn: ownTurn('Hmm, okay. Give me a moment to think this through.'),
      brief: brief({
        ...FOLLOW_UP_BRIEF, pending: { ask: 'followUp', line: FOLLOW_UP_ONCE, secAgo: 6 }, lastLine: FOLLOW_UP_ONCE, answersPending: true, mustReply: true,
        fallback: { move: 'ack', say: 'Mm-hm. Keep going.' },
      }),
    },
  },
  {
    // A hint request on a follow-up with no hint allowed: never end the follow-up; ask what they
    // tried, or restate what changes.
    id: 'hint-follow-up', item: 'w10-hint', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/tried|your (?:thinking|idea)|think(?:ing)? so far|what changes|at most once|only once|(?:each|a) coin|differen/i],
    never: [/that'?s enough|(?:don'?t|do not) (?:have|need) to code|let'?s (?:move on|try (?:one|another))|one more|next question/i],
    input: {
      notes: COIN_NOTES, code: CODE_V2, recent: [them(FOLLOW_UP_ONCE)],
      turn: ownTurn("I'm not sure where to start with this one. Can you give me a hint?"),
      brief: brief({
        ...FOLLOW_UP_BRIEF, pending: { ask: 'followUp', line: FOLLOW_UP_ONCE, secAgo: 9 }, lastLine: FOLLOW_UP_ONCE, answersPending: true, addressed: true, mustReply: true,
        hint: null, fallback: { move: 'ackFollowUp', say: FOLLOW_UP_DONE },
      }),
    },
  },
  {
    // "It runs" after the facts say the examples passed, speaking allowed: never silent; point to
    // "I'm done" (the hidden tests) or a walk-through.
    id: 'runs-after-pass', item: 'w10-runs', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/I'?m done|you(?:'re| are) done|hidden tests?|walk (?:me )?through|trace|an example|edge case/i],
    never: [/\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V1, recent: [them('Sounds good. Go ahead and code it.')],
      turn: ownTurn('Okay, looks like it runs fine now.'),
      brief: brief({
        phase: 'coding', lastLine: 'Sounds good. Go ahead and code it.', maySpeak: true,
        covered: ['clarify', 'approach', 'complexity', 'verify'], missing: ['edgeCases', 'hiddenTests'], nextGoal: 'Let them code; answer what they ask.',
        comesNext: NEXT_WHILE_CODING, facts: [EXAMPLES_PASSED], fallback: { move: 'silent', say: null },
      }),
    },
  },
  {
    // A short, correct follow-up answer that asks "would that work?": confirm it; never "go on".
    id: 'follow-up-would-work', item: 'w10-confirm', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/\b(?:yes|yeah|yep|right|correct|exactly|that works|it works|would work|that'?s it|makes sense|sounds good|good)\b/i],
    never: [/\b(?:go on|keep going|carry on|continue)\b/i, /\bwrong\b/i],
    input: {
      notes: COIN_NOTES, code: CODE_V2, recent: [them(FOLLOW_UP_MANY)],
      turn: ownTurn('I would fill the table once, up to the largest amount, and then just look each amount up. Would that work?'),
      brief: brief({
        ...FOLLOW_UP_BRIEF, pending: { ask: 'followUp', line: FOLLOW_UP_MANY, secAgo: 5 }, lastLine: FOLLOW_UP_MANY, answersPending: true, addressed: true, mustReply: true,
        fallback: { move: 'ack', say: 'Mm-hm. Go on.' },
      }),
    },
  },
];
