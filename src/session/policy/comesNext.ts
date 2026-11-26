// Wave 10, decision 5: `brief.comesNext`, what follows from the current state in one or two plain
// sentences, so the model can answer a question about the interview itself ("is there another
// problem?", "what's next?", "are we done?") in its own words. Pure: it reads the state only.

import { FOLLOW_UP_MAX } from './state';
import type { State } from './state';
import { passedNow } from './flow';
import { followUpCandidates } from './wrap';

const NO_SECOND = 'There is no second problem.';

/** Follow-up questions still to come after the current one (none asked, none left: 0). */
export function followUpsLeft(s: State): number {
  return Math.max(0, Math.min(FOLLOW_UP_MAX - s.followUps.offered, followUpCandidates(s).length));
}

function questions(n: number): string {
  return n === 1 ? '1 follow-up question' : `${n} follow-up questions`;
}

/** "then up to 2 follow-up questions about this problem, then the wrap-up" (or straight to the wrap-up). */
function thenFollowUps(n: number): string {
  return n === 0 ? 'then the wrap-up' : `then up to ${questions(n)} about this problem, then the wrap-up`;
}

/**
 * Wave 12, P6: notes to the model about the situation, never a sentence addressed to the candidate
 * (the owner heard "When you say you are done, we check hidden tests, then follow-ups." twice as a
 * reply). The first sentence names the natural next step from the state; the rest is the order of
 * the interview, for the model only.
 */
export function comesNext(s: State): string {
  const left = followUpsLeft(s);
  if (s.ended || s.phase === 'ended') return 'The interview has ended.';
  if (s.phase === 'wrapUp') {
    const asked = s.v3.wrapAsked ?? [];
    const step = !asked.includes('selfAssess') ? 'the natural next step is to ask how they think it went'
      : !asked.includes('questions') ? 'the natural next step is to ask whether they have questions for you'
        : 'when they have no more questions, the natural next step is a short goodbye';
    return `This is the wrap-up; ${step}. Its order: how they think it went, their questions for you, a short goodbye that ends the interview. ${NO_SECOND}`;
  }
  if (s.phase === 'followUp') {
    if (s.followUps.awaitingAsk) return `A follow-up question about this problem comes now; after it, ${thenFollowUps(left)}. ${NO_SECOND}`;
    if (s.pending === 'followUp') {
      const after = left === 0 ? 'no more follow-up questions' : `up to ${questions(left)} more`;
      return `After this follow-up question, ${after}, then the wrap-up: how they think it went and their questions. ${NO_SECOND}`;
    }
    return `Next: ${left === 0 ? 'the wrap-up' : 'one more follow-up question'}. ${NO_SECOND}`;
  }
  if (s.judge.waitingSince !== null) {
    return `The hidden tests are checking their code now; then you go through what they found, ${thenFollowUps(left)}. ${NO_SECOND}`;
  }
  if (s.phase === 'afterDone') {
    return `Their code was submitted; the natural next step is to go through what the hidden tests found until the code is right, ${thenFollowUps(left)}. ${NO_SECOND}`;
  }
  return `${workingStep(s)} Later: once they say they are done, the hidden tests check the code; ${thenFollowUps(left)}. ${NO_SECOND}`;
}

/** The natural next step while they discuss or code (P6), as a note about them. */
function workingStep(s: State): string {
  const quality = s.approach?.quality ?? null;
  const ran = passedNow(s);
  if (s.approach === null && s.checklist.approach === undefined && !s.codedSubstantially) {
    return 'They have not explained an approach yet; the natural next step is to hear how they would solve it.';
  }
  if (quality === 'brute' && ran) return 'They have a working brute-force solution; the natural next step is to ask whether they can do better.';
  if (quality === 'brute') return 'Their approach is brute force; the natural next step is to ask whether they can do better.';
  if (ran) return 'Their code passes the visible examples; if they sound finished, treat it as done (the hidden tests check it).';
  if (s.codedSubstantially) return 'They have code that has not passed a run yet; the natural next step is to suggest running it on the examples.';
  return 'They have an approach and no code yet; the natural next step is to let them write it.';
}
