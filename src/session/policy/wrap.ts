// Follow-ups and the end of the interview (SPEC 4.4 step 5, 4.8): follow-up → "that's enough" →
// one more or the self-assessment → "any questions for me?" → finish.

import {
  ackFollowUpLine, closingLine, followUpLeadIn, leaveFollowUpLine, oneMoreFollowUpLine, selfAssessLine,
  wrapUpLine,
} from '../lines';
import type { SelfAssessReason } from '../lines';
import { recordFollowUp } from './checks';
import { AFTER_ACK_SEC, FOLLOW_UP_MAX, WRAP_SOON_SEC, heardAfter, left, owe, setPending, timeAllows } from './state';
import { SELF_ASSESS_AFTER_COMPLEXITY, followUpLeadInV3, wrapComplexityLine } from './talkLines';
import type { State } from './state';
import { ask, effect, say } from './turn';
import type { Turn } from './turn';

export function followUpCandidates(s: State): number[] {
  const followUps = s.problem.hidden.followUps ?? [];
  const open = followUps.map((_, i) => i).filter((i) => !s.followUps.asked.includes(i));
  // "Can you optimise it?" is a trick question once the review has called the code optimal.
  if (s.review.value?.optimal === true) return open.filter((i) => followUps[i]?.kind !== 'optimize');
  return open;
}

/** Hands the choice of follow-up to the controller. False when there is nothing left to ask. */
export function offerFollowUp(s: State, t: Turn, leadIn: string): boolean {
  if (s.followUps.offered >= FOLLOW_UP_MAX) return false;
  const candidates = followUpCandidates(s);
  if (candidates.length === 0) return false;
  const verbalOnly = s.time.verbalOnly || !timeAllows(s, t.at);
  say(s, t, 'followUp', s.v3.on ? followUpLeadInV3(leadIn, verbalOnly) : followUpLeadIn(leadIn, verbalOnly), 'none');
  effect(t, 'pickFollowUp');
  t.out.followUp = { candidates, verbalOnly };
  s.phase = 'followUp';
  s.judge.result = null;
  s.followUps.offered += 1;
  s.followUps.current = null;
  s.followUps.talked = 0;
  s.followUps.nextAt = null;
  // Nothing is pending until the controller reports the question as spoken (followUpAsked): what
  // the candidate says before that cannot be an answer to it.
  s.followUps.awaitingAsk = true;
  setPending(s, null, t.at);
  return true;
}

/**
 * Decision 7 (v0.3): the code never passed, so the complexity question never came back after a
 * pass. When a plan or code is on record and the complexity is still not covered, the wrap-up asks
 * it once before the self-assessment. It also does after a pass when the candidate put the
 * question off ("Sure, we can come back to it.", wave-5 review m3).
 */
function owesWrapComplexity(s: State): boolean {
  if (!s.v3.on || s.v3.wrapComplexityAsked) return false;
  if (s.checklist.hiddenTests !== undefined && !s.v3.complexityDeferred) return false;
  if (s.claims.time !== null && s.claims.space !== null) return false;
  return s.approach !== null || s.checklist.approach !== undefined || s.codedSubstantially;
}

export function startSelfAssess(s: State, t: Turn, reason: SelfAssessReason): void {
  s.v3.complexityLetGo = null;
  s.phase = 'wrapUp';
  s.gate = null;
  s.judge.result = null;
  s.review.wantedSince = null;
  s.followUps.nextAt = null;
  s.followUps.awaitingAsk = false;
  if (owesWrapComplexity(s)) {
    s.v3.wrapComplexityAsked = true;
    s.v3.wrapComplexity = reason;
    const part = s.claims.time !== null ? 'space' : s.claims.space !== null ? 'time' : 'both';
    for (const dim of ['time', 'space'] as const) if (s.claims[dim] === null) owe(s, dim, t.at);
    const pending = part === 'both' ? 'complexity' : part === 'time' ? 'timeComplexity' : 'spaceComplexity';
    ask(s, t, 'askComplexity', wrapComplexityLine(reason, part), pending, 'none');
    return;
  }
  // The time's-up wording is a time line: its exact words matter.
  ask(s, t, 'selfAssess', selfAssessLine(reason), 'selfAssess', reason === 'timeUp' ? 'none' : 'reply');
}

/** The answer to the wrap-up's complexity question (or the wait for it ran out): the self-assessment. */
export function afterWrapComplexity(s: State, t: Turn): void {
  s.v3.wrapComplexity = null;
  ask(s, t, 'selfAssess', SELF_ASSESS_AFTER_COMPLEXITY, 'selfAssess', 'none');
}

/** What comes after the tests pass and nothing is left to ask: by time left (SPEC 4.4 step 5). */
export function followUpOrWrap(s: State, t: Turn, leadIn: string): void {
  const remaining = left(s, t.at);
  const tooLate = remaining !== null && remaining < WRAP_SOON_SEC;
  if (tooLate || !offerFollowUp(s, t, leadIn)) startSelfAssess(s, t, 'finished');
}

/** The controller reports which follow-up it spoke. */
export function onFollowUpAsked(s: State, t: Turn, index: number): void {
  const total = (s.problem.hidden.followUps ?? []).length;
  if (!Number.isInteger(index) || index < 0 || index >= total) return;
  if (!s.followUps.asked.includes(index)) s.followUps.asked.push(index);
  if (s.phase !== 'followUp' || !s.followUps.awaitingAsk) return;
  s.followUps.awaitingAsk = false;
  s.followUps.current = index;
  s.followUps.talked = 0;
  // The question itself has just been spoken: the wait for an answer starts now.
  s.lastLineAt = t.at;
  setPending(s, 'followUp', t.at);
  // Reported after it was spoken: it already counts as heard (v0.3 'spoken' timing).
  s.v3.pendingPlayedAt = t.at;
}

/** The candidate answered the follow-up: it counts as discussed, and that is enough. */
export function answerFollowUp(s: State, t: Turn): void {
  recordFollowUp(s, t);
  closeFollowUp(s, t, ackFollowUpLine(), 'ackFollowUp');
}

/**
 * Wave 9, decision 4: the brain's accepted words say the turn answers the follow-up. Their words are
 * the reply; the follow-up counts as discussed and the next step comes after the usual pause.
 */
export function followUpAnswered(s: State, t: Turn): void {
  recordFollowUp(s, t);
  if (s.pending === 'followUp') setPending(s, null, t.at);
  s.followUps.current = null;
  s.followUps.awaitingAsk = false;
  s.followUps.nextAt = t.at + AFTER_ACK_SEC;
}

/**
 * The "I'm done" button while a follow-up is waiting is the same as saying it: that was their
 * answer. A press before the question could be heard is ignored, and the hidden tests are not run
 * again either way: they are about the solution, not about the variant.
 */
export function doneWithFollowUp(s: State, t: Turn): void {
  if (s.pending === 'followUp' && heardAfter(t.heard, s.pendingAt)) answerFollowUp(s, t);
}

/** The candidate has no answer: leave it, uncovered, and move on. */
export function leaveFollowUp(s: State, t: Turn): void {
  closeFollowUp(s, t, leaveFollowUpLine(), 'ack');
}

function closeFollowUp(s: State, t: Turn, line: string, move: 'ackFollowUp' | 'ack'): void {
  say(s, t, move, line);
  setPending(s, null, t.at);
  s.followUps.current = null;
  s.followUps.awaitingAsk = false;
  s.followUps.nextAt = t.at + AFTER_ACK_SEC;
}

/** A few seconds after "that's enough": one more follow-up if time allows, else the self-assessment. */
export function afterFollowUp(s: State, t: Turn): void {
  s.followUps.nextAt = null;
  if (timeAllows(s, t.at) && offerFollowUp(s, t, oneMoreFollowUpLine())) return;
  startSelfAssess(s, t, 'finished');
}

export function askLastQuestions(s: State, t: Turn): void {
  ask(s, t, 'wrapUp', wrapUpLine(), 'questions');
}

export function finish(s: State, t: Turn, withClosingLine: boolean): void {
  if (withClosingLine) say(s, t, 'ack', closingLine());
  effect(t, 'finish');
  s.ended = true;
  s.phase = 'ended';
  s.gate = null;
  setPending(s, null, t.at);
}

export function onEndPressed(s: State, t: Turn): void {
  // Pressing End again, or while already wrapping up, means "take me to the report now".
  if (s.endPressed || s.phase === 'wrapUp') {
    finish(s, t, false);
    return;
  }
  s.endPressed = true;
  startSelfAssess(s, t, 'endPressed');
}
