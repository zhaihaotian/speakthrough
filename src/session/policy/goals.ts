// Wave 10c: `brief.nextGoal` says what layer 1 decided for THIS turn, as a plain instruction without
// the line's wording (the model no longer sees layer 1's line). A turn with no specific decision
// (layer 1 silent) keeps the phase-level goal. Sentences are short and carry no numbers.

import type { Decision, PendingAsk, UtteranceCategory } from '@/contracts';
import { leaveFollowUpLine } from '../lines';
import { asksForExample, demandsReply, demandsVerdict } from './cues';
import { flowQuestion } from './flow';
import { NOT_YET, PASS_NOTICED, WORKS_SHORT } from './flowLines';
import type { State } from './state';
import { GO_ON, GO_ON_SHORT, OFFER_REPLY, TESTS_RUNNING } from './talkLines';

export const GOAL = {
  // Wave 12, P4: only when they say they cannot answer.
  leaveFollowUp: 'They say they cannot answer this follow-up. Reassure them briefly and leave it: no hint, no answer, no new question. The next step comes from you afterwards.',
  // Wave 12, P4: honest, against the key points in the facts.
  closeFollowUp: 'Say plainly whether their idea works. If it misses a key point, say which in one sentence or ask one question that shows the gap.',
  checkFollowUp: 'They ask whether their follow-up answer or their code is right: answer plainly, their code from what its lines do (name the line), an idea against the key points; never deflect.',
  hint: 'Give the allowed hint in your own words.',
  discussFollowUp: 'Talk the follow-up through with them: react to their idea or answer their question about it, honestly. It is discussed, not coded.',
  nextFollowUp: 'Lead into the next follow-up question in a few words; the question itself is chosen for you.',
  goAhead: 'Tell them to go ahead and write the code.',
  complexity: 'Ask for the time and space complexity.',
  challengeComplexity: 'Their stated complexity does not fit their approach: ask them to check it, without giving the answer.',
  pushOptimize: 'Their solution works but is not the best: ask whether they can do better, without saying how.',
  walkthrough: 'Ask them to walk you through their code with a small example.',
  otherCases: 'Ask which other cases or inputs they would test.',
  approach: 'Ask how they would solve it, step by step.',
  approachFirst: 'Ask them to explain their approach before they write code.',
  // Wave 12, P6: the process is never recited (comesNext is notes, not a line).
  flow: 'Tell them their next step in your own words; never recite the process.',
  // Second replay of wave 12: "did we finish?" after the code passed is answered with the next step.
  flowOneMore: 'They ask whether the interview is over: not yet. Say plainly that you have one more question and lead into it; the question itself is chosen for you.',
  flowWrapUp: 'They ask whether the interview is over: the problem part is done. Say so plainly, then ask how they think the interview went; no goodbye yet.',
  flowStillOpen: 'They ask whether the interview is over: not yet. Say so plainly and ask your question in a few words.',
  // Second replay: "give me a test case" on a follow-up is a request, not thinking aloud.
  example: 'They ask you for an example or a test case: give one plainly in a few words, from the problem.',
  // Third replay: a demand for a verdict or for any reply is never met with silence.
  verdict: 'They want a plain verdict now: say whether it is right, their code from what its lines do (name the line), an idea from the facts; never deflect.',
  respond: 'They are waiting for your reply: answer what they asked last, plainly, in a few words.',
  // Fourth replay: the next follow-up rides on the reply to a turn that kept the floor.
  carryFollowUp: 'React to what they said in a few words (answer it if they asked something), then lead into the next follow-up question; the question itself is chosen for you.',
  checkIdea: 'Judge the idea they just explained, not the code or the last run: say plainly whether it works, or ask one question that shows the gap.',
  tried: 'They asked for help and no hint is left: ask what they have tried so far.',
  meaning: 'They did not follow your last line: say its point in simpler words, without repeating it.',
  replay: 'They asked to hear your last line again: say it again.',
  selfAssess: 'Ask them how they think the interview went.',
  wrapUp: 'Ask whether they have any questions for you.',
  // Wave 12, P5: the wrap-up's steps when layer 1 decided nothing specific.
  afterSelfAssess: 'React to how they think it went in a few words, then ask whether they have any questions for you.',
  wrapQuestions: 'Answer their question in a few words. If they have nothing more, say a short goodbye (intent close).',
  finish: 'Thank them and close the interview in a few words (intent close).',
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

/** Goals that ask a technical checklist question: never in the wrap-up (wave 12, P5). */
const TECHNICAL: readonly string[] = [GOAL.otherCases, GOAL.complexity, GOAL.walkthrough, GOAL.challengeComplexity, GOAL.pushOptimize, GOAL.approach, GOAL.approachFirst];

/** "Am I right?", "did I code it right?", "is it correct?", "tell me if I'm right" (wave 12). */
export function asksIfRight(text: string): boolean {
  return /\b(?:am i|is (?:it|that|this|my \w+)|was (?:it|that|i)|did i(?: \w+){0,3}|are (?:we|they)|i'?m)\s+(?:\w+\s+)?(?:right|correct)\b/i.test(text)
    || /\b(?:right|correct) or (?:not|wrong)\b/i.test(text);
}

/**
 * "Did we finish?" after the code passed (second replay): the next step layer 1 took is the answer:
 * one more follow-up, the wrap-up's first question, or the question still open.
 */
function flowGoal(out: Decision, before: State): string {
  if (before.phase !== 'afterDone' && before.phase !== 'followUp') return GOAL.flow;
  if (out.move === 'followUp') return GOAL.flowOneMore;
  if (out.move === 'selfAssess') return GOAL.flowWrapUp;
  if (out.move === 'rephraseLast' || /\?\s*$/.test(out.say ?? '')) return GOAL.flowStillOpen;
  return GOAL.flow;
}

/** The wrap-up's goal by its step (wave 12, P5): how it went, then their questions, then goodbye. */
export function wrapGoal(s: State): string {
  if (s.pending === 'selfAssess') return GOAL.afterSelfAssess;
  if (s.pending === 'questions') return GOAL.wrapQuestions;
  if (s.v3.wrapComplexity !== null) return GOAL.complexity;
  const asked = s.v3.wrapAsked ?? [];
  if (!asked.includes('selfAssess')) return GOAL.selfAssess;
  if (!asked.includes('questions')) return GOAL.wrapUp;
  return GOAL.wrapQuestions;
}

/**
 * The goal for layer 1's decision `out` on this turn (`before`: the state before it, `after`: the
 * state layer 1 left on its copy), or null when the decision is no more specific than the phase.
 */
export function goalForDecision(
  out: Decision, before: State, after: State, text: string, effective: UtteranceCategory | null = null,
): string | null {
  const goal = decisionGoal(out, before, after, text, effective);
  // Wave 12, P5: in the wrap-up no goal asks a technical checklist question.
  if (before.phase === 'wrapUp' && after.phase === 'wrapUp' && goal !== null && TECHNICAL.includes(goal)) return wrapGoal(after);
  return goal;
}

function decisionGoal(
  out: Decision, before: State, after: State, text: string, effective: UtteranceCategory | null,
): string | null {
  if (out.effects.includes('finish')) return out.say === null ? null : GOAL.finish;
  if (out.effects.includes('judge')) return null;
  // Wave 12, P4: "am I right?" on a follow-up is answered, never deflected.
  if (before.phase === 'followUp' && after.phase === 'followUp' && out.move !== 'hint' && asksIfRight(text)) return GOAL.checkFollowUp;
  // Wave 12, P6: "is it correct?" right after they explained an idea is about the idea.
  const working = before.phase === 'discussing' || before.phase === 'coding';
  if (working && effective === 'checkIdea') {
    const asked = after.v3.pendingSeq !== before.v3.pendingSeq && after.pending !== null ? ASK_GOAL[after.pending] : undefined;
    return asked && asked !== GOAL.approach ? `${GOAL.checkIdea} ${asked}` : GOAL.checkIdea;
  }
  if (out.move === 'ack' && out.say === leaveFollowUpLine()) return GOAL.leaveFollowUp;
  if (out.move === 'ackFollowUp') return GOAL.closeFollowUp;
  if (out.move === 'hint') return GOAL.hint;
  if (out.move === 'repeat' || out.replayRate !== null) return GOAL.replay;
  if (flowQuestion(text) && out.move !== 'silent') return flowGoal(out, before);
  if (asksForExample(text) && out.effects.includes('answerQuestion')) return GOAL.example;
  if (out.move === 'followUp' && before.phase === 'followUp') return GOAL.carryFollowUp;
  if (out.effects.includes('answerQuestion') && (asksIfRight(text) || demandsVerdict(text))) return GOAL.verdict;
  if (out.effects.includes('answerQuestion') && demandsReply(text)) return GOAL.respond;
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
