// The complexity question before the code passes (lead decision 4, v0.3): asked at most twice (one
// ask, one re-ask or rephrase). After that it is parked: the candidate may code, the go-ahead does
// not agree with a complexity nobody stated, and the question comes back once after the code passes
// (the judge pipeline asks for whatever part is still missing).

import type { Decision, InterviewPhase, PendingAsk } from '@/contracts';
import { questionSentence } from './cues';
import { approachKey, isComplexityAsk, setPending } from './state';
import type { State } from './state';
import { PARK_AFTER_REPHRASE, PARK_LINES } from './talkLines';
import { say } from './turn';
import type { Turn } from './turn';
import { variant } from './v3state';

export const COMPLEXITY_ASK_MAX = 2;

/** Words of a question about the complexity, in any of the ways the bank and the brain put it. */
export const COMPLEXITY_WORDS = /complexit|big o|running time|work grow|extra memory|how much memory|how fast/i;

function beforePass(phase: InterviewPhase): boolean {
  return phase === 'discussing' || phase === 'coding';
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

/** No more complexity questions until the code passes. */
export function complexityBlocked(s: State, phase: InterviewPhase = s.phase): boolean {
  return beforePass(phase) && (s.v3.complexityParked || s.v3.complexityAsks >= COMPLEXITY_ASK_MAX);
}

/** Counts the decision when it put the complexity question before the code passed. */
export function countComplexityAsk(s: State, d: Decision, phaseBefore: InterviewPhase): void {
  if (beforePass(phaseBefore) && asksComplexity(s, d)) s.v3.complexityAsks += 1;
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

/** Layer 1's last word: a complexity question past the limit becomes the parking line. */
export function capComplexity(s: State, t: Turn, phaseBefore: InterviewPhase): void {
  if (!beforePass(phaseBefore) || !asksComplexity(s, t.out)) return;
  if (complexityBlocked(s, phaseBefore)) parkComplexity(s, t);
}
