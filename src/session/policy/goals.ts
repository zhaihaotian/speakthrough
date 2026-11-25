// Wave 10c: `brief.nextGoal` says what layer 1 decided for THIS turn, as a plain instruction without
// the line's wording (the model no longer sees layer 1's line). A turn with no specific decision
// (layer 1 silent) keeps the phase-level goal. Sentences are short and carry no numbers.

import type { Decision, PendingAsk } from '@/contracts';
import { leaveFollowUpLine } from '../lines';
import { flowQuestion } from './flow';
import { NOT_YET, PASS_NOTICED, WORKS_SHORT } from './flowLines';
import type { State } from './state';
import { GO_ON, GO_ON_SHORT, OFFER_REPLY, TESTS_RUNNING } from './talkLines';

export const GOAL = {
  leaveFollowUp: 'They cannot answer this follow-up. Reassure them in a few words and leave it there: no hint, no answer, no new question. The next step comes from you afterwards.',
  closeFollowUp: 'Their answer is enough for this follow-up. Confirm it in your own words; no new question. The next step comes from you afterwards.',
  hint: 'Give the allowed hint in your own words.',
  discussFollowUp: 'Talk the follow-up through with them: react to their idea or answer their question about it. It is discussed, not coded.',
  nextFollowUp: 'Lead into the next follow-up question in a few words; the question itself is chosen for you.',
  goAhead: 'Tell them to go ahead and write the code.',
  complexity: 'Ask for the time and space complexity.',
  challengeComplexity: 'Their stated complexity does not fit their approach: ask them to check it, without giving the answer.',
  pushOptimize: 'Their solution works but is not the best: ask whether they can do better, without saying how.',
  walkthrough: 'Ask them to walk you through their code with a small example.',
  otherCases: 'Ask which other cases or inputs they would test.',
  approach: 'Ask how they would solve it, step by step.',
  approachFirst: 'Ask them to explain their approach before they write code.',
  flow: 'They ask about the interview itself: answer what comes next from the brief, in a few words.',
  meaning: 'They did not follow your last line: say its point in simpler words, without repeating it.',
  replay: 'They asked to hear your last line again: say it again.',
  selfAssess: 'Ask them how they think the interview went.',
  wrapUp: 'Ask whether they have any questions for you.',
  finish: 'Thank them and close the interview in a few words.',
  answer: 'Answer their question about the problem from what you know, in a few words.',
  answerCode: 'Answer their question about their code from the facts.',
  failing: 'Help them find why the failing input fails, with a question about what actually happens; never the fix.',
  restate: 'They misread the problem: restate the requirement in plain words.',
  checkIn: 'Ask what they are thinking about or where they are stuck; no hint.',
  encourage: 'They sound frustrated: encourage them in a few words, nothing else.',
  time: 'Tell them how much time is left, from the brief.',
  scopeCut: 'Suggest they get a simple version working first.',
  testsRunning: 'The tests are running now: tell them so in a few words.',
  runIt: 'Tell them to go ahead and run it.',
  submit: 'Tell them to say they are done when they are happy with it, and you will check it against your tests.',
  goOn: 'Let them go on: a short acknowledgement at most, no question.',
  react: 'React to what they said in a few words, then let them go on.',
} as const;

const ASK_GOAL: Partial<Record<PendingAsk, string>> = {
  complexity: GOAL.complexity, timeComplexity: GOAL.complexity, spaceComplexity: GOAL.complexity,
  confirmComplexity: GOAL.challengeComplexity, walkthrough: GOAL.walkthrough, otherCases: GOAL.otherCases,
  approach: GOAL.approach, failingInput: GOAL.failing, selfAssess: GOAL.selfAssess, questions: GOAL.wrapUp,
  optimize: GOAL.pushOptimize,
};

const MOVE_GOAL: Partial<Record<Decision['move'], string>> = {
  ackFollowUp: GOAL.closeFollowUp, followUp: GOAL.nextFollowUp, goAhead: GOAL.goAhead,
  askComplexity: GOAL.complexity, challengeComplexity: GOAL.challengeComplexity, pushOptimize: GOAL.pushOptimize,
  askWalkthrough: GOAL.walkthrough, askOtherCases: GOAL.otherCases, askApproachFirst: GOAL.approachFirst,
  selfAssess: GOAL.selfAssess, wrapUp: GOAL.wrapUp, answer: GOAL.answer, answerCode: GOAL.answerCode,
  probe: GOAL.failing, askFailingInput: GOAL.failing, pointAtBug: GOAL.failing, restate: GOAL.restate,
  checkIn: GOAL.checkIn, encourage: GOAL.encourage, timeAnswer: GOAL.time, timeWarning: GOAL.time,
  scopeCut: GOAL.scopeCut, repeat: GOAL.replay, rephraseLast: GOAL.meaning,
};

const ACK_GOAL: readonly [readonly string[], string][] = [
  [[TESTS_RUNNING, 'Okay. The tests are still running.'], GOAL.testsRunning],
  [[NOT_YET], GOAL.flow],
  [[PASS_NOTICED, WORKS_SHORT], GOAL.submit],
  [[...GO_ON, ...GO_ON_SHORT, OFFER_REPLY], GOAL.goOn],
];

/**
 * The goal for layer 1's decision `out` on this turn (`before`: the state before it, `after`: the
 * state layer 1 left on its copy), or null when the decision is no more specific than the phase.
 */
export function goalForDecision(out: Decision, before: State, after: State, text: string): string | null {
  if (out.effects.includes('finish')) return out.say === null ? null : GOAL.finish;
  if (out.effects.includes('judge')) return null;
  if (out.move === 'ack' && out.say === leaveFollowUpLine()) return GOAL.leaveFollowUp;
  if (out.move === 'ackFollowUp') return GOAL.closeFollowUp;
  if (out.move === 'hint') return GOAL.hint;
  if (out.move === 'repeat' || out.replayRate !== null) return GOAL.replay;
  if (flowQuestion(text) && out.move !== 'silent') return GOAL.flow;
  const onFollowUp = before.phase === 'followUp' && after.phase === 'followUp' && after.pending === 'followUp';
  // A question the line asks (or asks again) says what the line is for.
  const asks = after.v3.pendingSeq !== before.v3.pendingSeq || /\?\s*$/.test(out.say ?? '');
  const asked = asks && after.pending !== null ? ASK_GOAL[after.pending] : undefined;
  if (asked && out.move !== 'rephraseLast' && !onFollowUp) return asked;
  if (onFollowUp) return out.move === 'rephraseLast' ? GOAL.meaning : GOAL.discussFollowUp;
  const byMove = MOVE_GOAL[out.move];
  if (byMove) return byMove;
  if (out.move === 'ack' && out.say !== null) {
    if (/\brun it\b/i.test(out.say) && !/no need/i.test(out.say)) return GOAL.runIt;
    return ACK_GOAL.find(([lines]) => lines.includes(out.say as string))?.[1] ?? GOAL.react;
  }
  if (out.move === 'react') return GOAL.react;
  return null;
}
