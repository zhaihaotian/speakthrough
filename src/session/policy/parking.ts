// The complexity question before the code passes (lead decision 4, v0.3): asked at most twice (one
// ask, one re-ask or rephrase). After that it is parked: the candidate may code, the go-ahead does
// not agree with a complexity nobody stated, and the question comes back once after the code passes
// (the judge pipeline asks for whatever part is still missing).
// After the pass (lead decision 7) parking means nothing: the code is there. The question is asked
// at most twice there too; "I don't know" gets a short explanation of what is asked, and after the
// second ask the question is let go uncovered and the interview moves on.

import type { Decision, InterviewPhase, PendingAsk } from '@/contracts';
import { questionSentence } from './cues';
import { approachKey, isComplexityAsk, setPending } from './state';
import type { State } from './state';
import { advance } from './pipeline';
import { AFTER_PASS_EXPLAIN, DEFER_LINE, LET_GO_COMPLEXITY, PARK_AFTER_REPHRASE, PARK_LINES } from './talkLines';
import { ask, say, spoke } from './turn';
import type { Turn } from './turn';
import { variant } from './v3state';

export const COMPLEXITY_ASK_MAX = 2;
/** Asks of the complexity question after the code passed (decision 7). */
export const COMPLEXITY_ASK_AFTER_MAX = 2;

/** Words of a question about the complexity, in any of the ways the bank and the brain put it. */
export const COMPLEXITY_WORDS = /complexit|big o|running time|work grow|extra memory|how much memory|how fast/i;

export function beforePass(phase: InterviewPhase): boolean {
  return phase === 'discussing' || phase === 'coding';
}

/** The judge pipeline after every hidden test passed (a failure sends the phase back to coding). */
export function afterPass(phase: InterviewPhase): boolean {
  return phase === 'afterDone';
}

/** The question sentence of these words is about the complexity. */
export function asksAboutComplexity(words: string): boolean {
  return COMPLEXITY_WORDS.test(questionSentence(words) ?? '');
}

/** The decision puts the complexity question (again): a new ask, a re-ask, or a rephrase of it. */
export function asksComplexity(s: State, d: Decision): boolean {
  if (!isComplexityAsk(s.pending) || d.move === 'challengeComplexity' || d.move === 'repeat') return false;
  if (d.move === 'askComplexity' || d.move === 'rephraseLast') return true;
  return d.say !== null && asksAboutComplexity(d.say);
}

/** No more complexity questions: until the code passes, or at all after the two asks after the pass. */
export function complexityBlocked(s: State, phase: InterviewPhase = s.phase): boolean {
  if (afterPass(phase)) return s.v3.complexityAsksAfter >= COMPLEXITY_ASK_AFTER_MAX;
  return beforePass(phase) && (s.v3.complexityParked || s.v3.complexityAsks >= COMPLEXITY_ASK_MAX);
}

/** Counts the decision when it put the complexity question, before or after the code passed. */
export function countComplexityAsk(s: State, d: Decision, phaseBefore: InterviewPhase): void {
  if (!asksComplexity(s, d)) return;
  if (beforePass(phaseBefore)) s.v3.complexityAsks += 1;
  else if (afterPass(phaseBefore)) s.v3.complexityAsksAfter += 1;
}

/** What the complexity question meant, said as a statement: an answer to "what do you mean?" that asks nothing. */
function meant(pending: PendingAsk | null): string {
  if (pending === 'timeComplexity') return 'I meant how the running time grows as the input gets bigger.';
  if (pending === 'spaceComplexity') return 'I meant how much extra memory it uses as the input grows.';
  return 'I meant how the running time and the extra memory grow as the input gets bigger.';
}

/**
 * Lets the question go until the code passes: no question pending, the gate open, and a line that
 * does not agree with anything ("Okay, let's see it in code. We'll come back to complexity.").
 */
export function parkComplexity(s: State, t: Turn): void {
  const rephrased = t.out.move === 'rephraseLast' ? meant(s.pending) : null;
  s.gate = null;
  s.v3.complexityParked = true;
  s.v3.parkOwed = false;
  setPending(s, null, t.at);
  if (s.phase === 'discussing') {
    // A go-ahead in all but the words: the next real edit starts the coding.
    const slot = s.approach ? (s.approach.quality === 'optimal' ? 'optimal' : approachKey(s.approach)) : 'parked';
    if (!s.goAheadFor.includes(slot)) s.goAheadFor.push(slot);
  }
  const rephrase = s.v3.on ? 'none' : 'reply';
  t.out.replayRate = null;
  if (rephrased) {
    // They asked what the question meant: say what it meant, without asking it a third time.
    say(s, t, 'rephraseLast', `${rephrased} ${PARK_AFTER_REPHRASE}`, rephrase);
    return;
  }
  say(s, t, 'ack', variant(s.v3, 'parkComplexity', PARK_LINES, s.v3.recent), rephrase);
}

/**
 * After the pass, past the limit: the question is left uncovered (the report says so) and the
 * pipeline goes on, its next lead-in neutral. Nothing promises that it comes back.
 */
export function letGoComplexity(s: State, t: Turn): void {
  Object.assign(t.out, { move: 'silent', say: null, replayRate: null, askChip: false });
  setPending(s, null, t.at);
  s.v3.complexityLetGo = 'unsaid';
  advance(s, t, 'stall');
  if (spoke(t)) return;
  // The review is not back yet: say that the question is let go; the pipeline goes on after it.
  s.v3.complexityLetGo = 'said';
  say(s, t, 'ack', LET_GO_COMPLEXITY, 'none');
}

/** "I don't know" to the complexity question after the pass: what it means, once; then let it go. */
export function dontKnowAfterPass(s: State, t: Turn, pending: PendingAsk | null): void {
  if (s.v3.complexityAsksAfter >= COMPLEXITY_ASK_AFTER_MAX || !isComplexityAsk(pending) || pending === null) {
    letGoComplexity(s, t);
    return;
  }
  ask(s, t, 'rephraseLast', AFTER_PASS_EXPLAIN[pending] ?? AFTER_PASS_EXPLAIN.complexity ?? '', pending, 'none');
}

/** Layer 1's last word: a complexity question past the limit becomes the parking line (or, after the pass, is let go). */
export function capComplexity(s: State, t: Turn, phaseBefore: InterviewPhase): void {
  if (!asksComplexity(s, t.out) || !complexityBlocked(s, phaseBefore)) return;
  if (beforePass(phaseBefore)) parkComplexity(s, t);
  else if (afterPass(phaseBefore) && afterPass(s.phase)) letGoComplexity(s, t);
}

/** Questions a candidate may put off ("later"); the failing input and the wrap-up are not let go. */
const DEFERRABLE: readonly PendingAsk[] = [
  'complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity', 'approach', 'walkthrough', 'otherCases',
  'optimize', 'checkIn',
];

export function deferrable(pending: PendingAsk | null): boolean {
  return pending !== null && DEFERRABLE.includes(pending);
}

/**
 * "Let me think about it later" (m3): "Sure, we can come back to it." and the question is let go.
 * Before the pass the complexity question is parked as after its second ask; after the pass it is
 * let go uncovered, and the pipeline goes on at the next quiet tick with a neutral lead-in.
 */
export function deferQuestion(s: State, t: Turn, pending: PendingAsk | null): void {
  if (isComplexityAsk(pending) && beforePass(s.phase)) parkComplexity(s, t);
  else if (isComplexityAsk(pending) && afterPass(s.phase)) {
    s.v3.complexityLetGo = 'said';
    // "We can come back to it" is a promise: the wrap-up asks it once (review m3).
    s.v3.complexityDeferred = true;
  }
  setPending(s, null, t.at);
  t.out.replayRate = null;
  say(s, t, 'ack', DEFER_LINE, 'none');
}
