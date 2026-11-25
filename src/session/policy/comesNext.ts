// Wave 10, decision 5: `brief.comesNext`, what follows from the current state in one or two plain
// sentences, so the model can answer a question about the interview itself ("is there another
// problem?", "what's next?", "are we done?") in its own words. Pure: it reads the state only.

import { FOLLOW_UP_MAX } from './state';
import type { State } from './state';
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

export function comesNext(s: State): string {
  const left = followUpsLeft(s);
  if (s.ended || s.phase === 'ended') return 'The interview has ended.';
  if (s.phase === 'wrapUp') {
    return `This is the wrap-up: how they think it went, then any questions they have for you, then the interview ends. ${NO_SECOND}`;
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
    return `The hidden tests are checking their code now; you go through what they found, ${thenFollowUps(left)}. ${NO_SECOND}`;
  }
  if (s.phase === 'afterDone') {
    return `You go through what the hidden tests found until the code is right, ${thenFollowUps(left)}. ${NO_SECOND}`;
  }
  return `When they say they are done, you check the code against hidden tests; ${thenFollowUps(left)}. ${NO_SECOND}`;
}
