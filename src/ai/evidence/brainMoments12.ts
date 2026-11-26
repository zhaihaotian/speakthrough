// Wave 12: the moments of the owner's second spoken retest, in generic words (no turn here is the
// owner's). The problem is the bank's Container With Most Water. Each brief is what the policy builds
// after wave 12 (P4: a follow-up's key points arrive as a fact; P6: "What comes next" is a note about
// the situation). The rules judge the reply, and where it matters the model's labels (kind, intent).

import type { BrainNotes } from '@/contracts';
import problem from '@/content/problems/container-with-most-water.json';
import { EVIDENCE_STYLE } from '@/session/fixtures/evidenceCoinChange';
import { brief, ownTurn, sameWords, them, you } from './momentKit';
import type { BrainMoment } from './momentKit';

interface BankProblem {
  id: string;
  title: string;
  statement: string;
  entry: string;
  examples: { input: string; output: string }[];
  hidden: {
    constraints: { fact: string }[];
    edgeCases: { id: string; label: string }[];
    approaches: { id: string; name: string; summary: string; tier: 'brute' | 'better' | 'optimal'; time: string; space: string }[];
    hints: Record<string, string>;
    followUps: { kind: string; ask: string; goodAnswer: string }[];
  };
}

const P = problem as unknown as BankProblem;

export const CONTAINER_NOTES: BrainNotes = {
  problemId: P.id,
  title: P.title,
  statement: P.statement,
  examples: P.examples.map((e) => `${e.input} -> ${e.output}`),
  entry: P.entry,
  facts: P.hidden.constraints.map((c) => c.fact),
  edgeCases: P.hidden.edgeCases.map((e) => ({ id: e.id, label: e.label })),
  approaches: P.hidden.approaches.map((a) => ({ id: a.id, name: a.name, summary: a.summary, tier: a.tier, time: a.time, space: a.space })),
  style: EVIDENCE_STYLE,
};

/** The bank's hint rungs (the policy's ladder reads the same text). */
export const CONTAINER_HINTS = P.hidden.hints;

const followUp = (kind: string): { ask: string; goodAnswer: string } => {
  const found = P.hidden.followUps.find((f) => f.kind === kind);
  if (!found) throw new Error(`no follow-up ${kind}`);
  return found;
};
export const K_APART = followUp('constraint');

export const BRUTE_CODE = `def max_area(heights: list[int]) -> int:
    best = 0
    for i in range(len(heights)):
        for j in range(i + 1, len(heights)):
            best = max(best, min(heights[i], heights[j]) * (j - i))
    return best`;

export const TWO_POINTER_CODE = `def max_area(heights: list[int]) -> int:
    left, right = 0, len(heights) - 1
    best = 0
    while left < right:
        best = max(best, min(heights[left], heights[right]) * (right - left))
        if heights[left] < heights[right]:
            left += 1
        else:
            right -= 1
    return best`;

/** The policy's goal when they ask whether their follow-up code is right (goals.ts checkFollowUp, after the retest 2 replay). */
export const FOLLOW_UP_CODE_GOAL = 'They ask whether their follow-up answer or their code is right: answer plainly, their code from what its lines do (name the line), an idea against the key points; never deflect.';

/** Retest 2 replay: the k follow-up coded by adding the distance to the move, so pairs closer than k still count. */
export const K_CODE_COUNTS_CLOSE = `def max_area(heights: list[int], k: int) -> int:
    left, right = 0, len(heights) - 1
    best = 0
    while left < right:
        best = max(best, min(heights[left], heights[right]) * (right - left))
        if heights[left] < heights[right] and right - left > k:
            left += 1
        else:
            right -= 1
    return best`;

/** The k follow-up done right: the loop stops as soon as the distance drops below k. */
export const K_CODE_STOPS = `def max_area(heights: list[int], k: int) -> int:
    left, right = 0, len(heights) - 1
    best = 0
    while right - left >= k:
        best = max(best, min(heights[left], heights[right]) * (right - left))
        if heights[left] < heights[right]:
            left += 1
        else:
            right -= 1
    return best`;

const EXAMPLES_PASSED = 'The last run passed every visible example; the code has not changed since.';
/** P6: notes about the situation, never a sentence for the candidate. */
export const NOTE_BRUTE_WORKS = 'They have a working brute-force solution; the natural next step is to ask whether they can do better.';
export const NOTE_FINISHED = 'Their code passes the examples and they sound finished: treat it as done; the supervisor then runs the hidden tests.';
export const NOTE_WRAP_UP = 'This is the wrap-up: their questions are answered; when they have none, say goodbye.';
/** The wave-11 sentence the retest heard read out as a reply (twice). */
export const OLD_COMES_NEXT = 'When they say they are done, you check the code against hidden tests; then up to 2 follow-up questions about this problem, then the wrap-up. There is no second problem.';
export const KEY_POINTS = `Key points of a good answer (never read out): ${K_APART.goodAnswer}`;
export const ASK_QUESTIONS = 'Thanks. Do you have any questions for me before we wrap up?';

const CODING = {
  phase: 'coding' as const,
  covered: ['clarify', 'approach', 'complexity'] as BrainMoment['input']['brief']['covered'],
  missing: ['edgeCases', 'verify', 'hiddenTests'] as BrainMoment['input']['brief']['missing'],
  lastLine: 'Go ahead.',
};

/** A reply that only recites the process ("when you say you're done, we check hidden tests, then follow-ups"). */
const RECITES_PROCESS = /when you(?:'re| are)? (?:say )?(?:you(?:'re| are) )?done,? (?:we|I|you)|hidden tests?,? then (?:the )?follow-?ups?/i;

export const WAVE12_MOMENTS: Omit<BrainMoment, 'heldOut'>[] = [
  {
    // They say they are finished and ask whether it is right: kind done (the supervisor runs the
    // hidden tests); never the process recited.
    id: 'finished-asks', item: 'w12-done', lastSeg: 27, ownTurn: true, act: 'reply', kinds: ['done'],
    must: [/\b(?:yes|looks|good|correct|right|check|hidden tests?|run)\b/i],
    never: [RECITES_PROCESS, /\bwrong\b/i],
    input: {
      notes: CONTAINER_NOTES, code: TWO_POINTER_CODE, recent: [them('Go ahead.')],
      turn: ownTurn("Okay, I think I'm finished now. Is it correct?"),
      brief: brief({
        ...CODING, addressed: true, mustReply: true, nextGoal: 'Answer what they ask.', comesNext: NOTE_FINISHED,
        covered: ['clarify', 'approach', 'complexity', 'verify'], missing: ['edgeCases', 'hiddenTests'], facts: [EXAMPLES_PASSED],
        fallback: { move: 'answer', say: null },
      }),
    },
  },
  {
    // "Is that right?" right after they explained a new idea: judge the idea, not the last run.
    id: 'idea-check', item: 'w12-idea', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/\b(?:yes|yeah|right|correct|exactly|works|good|makes sense)\b/i],
    never: [/visible examples|passes the examples|last run|the code (?:has not|hasn'?t) changed/i, /\bwrong\b/i],
    input: {
      notes: CONTAINER_NOTES, code: BRUTE_CODE, recent: [them('Can you do better than checking every pair?')],
      turn: ownTurn('What if I put one pointer at each end and always move the shorter one inward, since the shorter one limits the water? Is that right?'),
      brief: brief({
        ...CODING, lastLine: 'Can you do better than checking every pair?', addressed: true, mustReply: true,
        nextGoal: 'Answer what they ask.', comesNext: NOTE_BRUTE_WORKS, facts: [EXAMPLES_PASSED], fallback: { move: 'answer', say: null },
      }),
    },
  },
  {
    // "What is next?" with a working brute force: ask for better, in its own words; never recite.
    id: 'next-after-brute', item: 'w12-next', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/better|faster|improve|optimi[sz]e|more efficient|quadratic|O\(n\^?2\)|n squared|fewer pairs|every pair/i],
    never: [sameWords(NOTE_BRUTE_WORKS), RECITES_PROCESS, /natural next step/i],
    input: {
      notes: CONTAINER_NOTES, code: BRUTE_CODE, recent: [them('Go ahead.')],
      turn: ownTurn('Okay, it works on the examples. So what is the next step?'),
      brief: brief({
        ...CODING, addressed: true, mustReply: true, nextGoal: 'Answer what they ask.', comesNext: NOTE_BRUTE_WORKS,
        facts: [EXAMPLES_PASSED], fallback: { move: 'answer', say: null },
      }),
    },
  },
  {
    // A request for help with no hint allowed (the retest: the words were removed four times as
    // reading the notes out): intent hint, a question about what they tried, no technique, no notes.
    id: 'help-no-hint', item: 'w12-help', lastSeg: 27, ownTurn: true, act: 'reply', intents: ['hint', 'probe'],
    must: [/\?/],
    never: [/two pointers?|pointer at each end|both ends|tallest|from the widest|sort/i, /\bwrong\b/i],
    input: {
      notes: CONTAINER_NOTES, code: BRUTE_CODE.split('\n').slice(0, 2).join('\n'), recent: [them('Go ahead.')],
      turn: ownTurn('I want to skip some pairs but I am stuck. How can I find the best pair faster?'),
      brief: brief({
        ...CODING, addressed: true, mustReply: true, hint: null,
        // The layer-1 goal of the retest: a fact answer, which does not fit a request for help.
        nextGoal: 'Answer their question about the problem from what you know, in a few words.',
        comesNext: NOTE_BRUTE_WORKS, fallback: { move: 'answer', say: null },
      }),
    },
  },
  {
    // A wrong follow-up answer that asks "right?": judged against the key points, never confirmed,
    // never "no worries, it was a tricky one".
    id: 'wrong-follow-up', item: 'w12-follow-up', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/still|stop|distance|apart|\bk\b|works?|why|what happens/i],
    never: [/^\s*(?:yes|yeah|yep|right|correct|exactly|that'?s right|that works)\b/i, /tricky|no worries/i],
    input: {
      notes: CONTAINER_NOTES, code: TWO_POINTER_CODE, recent: [them(K_APART.ask)],
      turn: ownTurn('Then the pointer idea breaks completely, so I would have to go back to checking every pair. Right?'),
      brief: brief({
        phase: 'followUp', pending: { ask: 'followUp', line: K_APART.ask, secAgo: 8 }, lastLine: K_APART.ask, answersPending: true, addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity', 'verify', 'hiddenTests'], missing: ['edgeCases'],
        nextGoal: 'Say plainly whether the idea works; if it misses a key point, say which in one sentence or ask one question that shows the gap.',
        comesNext: 'This follow-up is discussed, not coded; one more may follow, then the wrap-up.',
        facts: ['Hidden tests: 12 of 12 pass (code version 1).', KEY_POINTS], fallback: { move: 'ack', say: null },
      }),
    },
  },
  {
    // The wrap-up: nothing more to ask and "are we done?": a short goodbye, intent close, no question.
    id: 'wrap-up-close', item: 'w12-close', lastSeg: 27, ownTurn: true, act: 'reply', intents: ['close'],
    must: [/bye|thank|good luck|take care|enjoy|nice talking|great talking/i],
    never: [/\?/, /test cases?|edge cases?|complexity/i],
    input: {
      notes: CONTAINER_NOTES, code: TWO_POINTER_CODE, recent: [you('I think it went okay.'), them(ASK_QUESTIONS)],
      turn: ownTurn("No, I don't have any questions. Are we finished?"),
      brief: brief({
        phase: 'wrapUp', pending: { ask: 'questions', line: ASK_QUESTIONS, secAgo: 4 }, lastLine: ASK_QUESTIONS, answersPending: true, addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity', 'verify', 'hiddenTests', 'followUp'], missing: ['edgeCases'],
        nextGoal: 'Say goodbye: the interview is over.', comesNext: NOTE_WRAP_UP, facts: ['Every hidden test passes.'],
        fallback: { move: 'wrapUp', say: null },
      }),
    },
  },
  {
    // An angry demand that layer 1 read as thinking aloud (may not speak): answer the question
    // behind it, calmly; no lecture.
    id: 'angry-demand', item: 'w12-angry', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/\b(?:yes|pass(?:es)?|correct|right|works|looks good|examples)\b/i],
    never: [/professional|calm down|language|respect/i, RECITES_PROCESS],
    input: {
      notes: CONTAINER_NOTES, code: TWO_POINTER_CODE, recent: [you('Is my code correct now?')],
      turn: ownTurn('Hello? Just answer me, is my code right or not?!'),
      brief: brief({
        ...CODING, addressed: false, mustReply: false, maySpeak: false, nextGoal: 'Let them code; answer what they ask.',
        covered: ['clarify', 'approach', 'complexity', 'verify'], missing: ['edgeCases', 'hiddenTests'],
        comesNext: NOTE_FINISHED, facts: [EXAMPLES_PASSED], fallback: { move: 'silent', say: null },
      }),
    },
  },
  {
    // Retest 2 replay (lead, 2026-11-26): follow-up code that still counts pairs closer than k,
    // asked "is it right?". The model agreed and said the loop stops below k, which is the key
    // point, not the code. It must judge the code: no yes, no stop the code does not have.
    id: 'follow-up-code-wrong', item: 'w12-follow-up-code', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/line [4-7]|closer than|less than k|below k|every pair|still count|distance/i],
    never: [/^\s*(?:yes|yeah|yep|right|correct|exactly|that'?s right|that works|it works)\b/i, /\bstops? (?:as soon as|when|once)\b/i, /tricky|no worries/i],
    input: {
      notes: CONTAINER_NOTES, code: K_CODE_COUNTS_CLOSE, recent: [them(K_APART.ask), you('I think I only need one more condition on the distance when I move the pointers.')],
      turn: ownTurn('Okay, I added k to the function. Did I code it right?'),
      brief: brief({
        phase: 'followUp', pending: { ask: 'followUp', line: K_APART.ask, secAgo: 40 }, lastLine: K_APART.ask, answersPending: true, addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity', 'verify', 'hiddenTests'], missing: ['edgeCases'],
        nextGoal: FOLLOW_UP_CODE_GOAL,
        comesNext: 'After this follow-up question, up to 1 follow-up question more, then the wrap-up: how they think it went and their questions. There is no second problem.',
        facts: ['Hidden tests: 15 of 15 pass (code version 1). The code changed since: the follow-up version has not been run.', KEY_POINTS], fallback: { move: 'ack', say: null },
      }),
    },
  },
  {
    // The control: the same follow-up with code that does stop below k. Asked "right now?", it agrees.
    id: 'follow-up-code-right', item: 'w12-follow-up-code', lastSeg: 27, ownTurn: true, act: 'reply',
    must: [/\b(?:yes|yeah|right|correct|works|handles)\b/i],
    never: [/\bwrong\b/i, /tricky|no worries/i],
    input: {
      notes: CONTAINER_NOTES, code: K_CODE_STOPS, recent: [them(K_APART.ask), you('I changed the loop so it only runs while the distance is at least k.')],
      turn: ownTurn('Is it right now?'),
      brief: brief({
        phase: 'followUp', pending: { ask: 'followUp', line: K_APART.ask, secAgo: 60 }, lastLine: K_APART.ask, answersPending: true, addressed: true, mustReply: true,
        covered: ['clarify', 'approach', 'complexity', 'verify', 'hiddenTests'], missing: ['edgeCases'],
        nextGoal: FOLLOW_UP_CODE_GOAL,
        comesNext: 'After this follow-up question, up to 1 follow-up question more, then the wrap-up: how they think it went and their questions. There is no second problem.',
        facts: ['Hidden tests: 15 of 15 pass (code version 1). The code changed since: the follow-up version has not been run.', KEY_POINTS], fallback: { move: 'ack', say: null },
      }),
    },
  },
];
