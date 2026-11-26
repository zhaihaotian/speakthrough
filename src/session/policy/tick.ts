// What the passage of time does (SPEC 4.6): the clock's checkpoints first, then whatever the
// interview is waiting on, then the stuck rule. At most one line per tick.

import { isHalfGone } from '../clock';
import { scopeCutLine, timeWarningLine } from '../lines';
import { giveHint, stuckTick } from './hints';
import { pipelineTick } from './pipeline';
import {
  FOLLOW_UP_TALK_WORDS, QUESTIONS_WAIT_SEC, SELF_ASSESS_WAIT_SEC, STALL_AFTER_REPLY_SEC, left, quietFor,
} from './state';
import type { State } from './state';
import { ask, isFresh, say, spoke } from './turn';
import { askApproachFirst } from './approach';
import { FOLLOW_UP_HOLD_SEC, followUpTickV3, passTick } from './flow';
import type { Turn } from './turn';
import { afterFollowUp, afterWrapComplexity, answerFollowUp, askLastQuestions, finish, leaveFollowUp, startSelfAssess } from './wrap';

/** Keeps `verbalOnly` true from the warning checkpoint on, whether or not a tick landed on it. */
export function syncClock(s: State, at: number): void {
  const remaining = left(s, at);
  if (remaining !== null && s.cfg.warnAt !== null && remaining <= s.cfg.warnAt) s.time.verbalOnly = true;
}

/** Wave 12, P5 (hybrid): a wrap-up with nothing pending and no turn for this long ends with the closing line. */
export const WRAP_IDLE_SEC = 60;

function wrapUpTick(s: State, t: Turn): void {
  // Still talking (the rest of a self-assessment, say) is not silence.
  const waited = t.at - Math.max(s.pendingAt, s.lastActivityAt);
  if (s.pending === 'questions' && waited >= QUESTIONS_WAIT_SEC) finish(s, t, true);
  else if (s.hybridNow === true && s.pending === null && s.v3.wrapComplexity === null
    && t.at - Math.max(s.pendingAt, s.lastActivityAt, s.lastLineAt) >= WRAP_IDLE_SEC) finish(s, t, true);
  // The wrap-up's complexity question with no answer: on to the self-assessment (decision 7).
  else if (s.v3.wrapComplexity !== null && waited >= QUESTIONS_WAIT_SEC) afterWrapComplexity(s, t);
  // Nobody answered "how do you think it went?": do not leave the session hanging on it.
  else if (s.pending === 'selfAssess' && waited >= SELF_ASSESS_WAIT_SEC) askLastQuestions(s, t);
}

function checkpointTick(s: State, t: Turn, remaining: number): void {
  const { scopeCutAt, warnAt } = s.cfg;
  if (warnAt !== null && remaining <= warnAt && !s.time.warnDone) {
    s.time.warnDone = true;
    // Past the warning it is too late for "let's get something working first".
    s.time.scopeCutDone = true;
    const line = timeWarningLine(remaining);
    // They may have just asked for the time and heard exactly this.
    if (isFresh(s, line)) say(s, t, 'timeWarning', line, 'none');
    return;
  }
  if (scopeCutAt !== null && remaining <= scopeCutAt && !s.time.scopeCutDone) {
    s.time.scopeCutDone = true;
    const notWritingYet = s.phase === 'discussing' && !s.codedSubstantially && s.judge.version === 0;
    if (notWritingYet) say(s, t, 'scopeCut', scopeCutLine());
  }
}

/** Half the time gone and still no approach on the table: one hint, once. */
function halfTimeTick(s: State, t: Turn): void {
  if (s.time.halfDone || !isHalfGone(s.cfg.totalSec, t.at)) return;
  s.time.halfDone = true;
  const working = s.phase === 'discussing' || s.phase === 'coding';
  if (working && !s.approach && !s.checklist.approach && s.judge.version === 0) giveHint(s, t);
}

function followUpTick(s: State, t: Turn): void {
  // Wave 12, P4: the model's own question on the follow-up is open: the next step waits for its
  // answer, or for FOLLOW_UP_HOLD_SEC with no turn.
  if (s.v3.followUpQ != null) {
    if (s.followUps.current === null && !s.followUps.awaitingAsk && s.followUps.nextAt === null) {
      if (t.at - Math.max(s.v3.followUpQ, s.lastActivityAt) >= FOLLOW_UP_HOLD_SEC) {
        s.v3.followUpQ = null;
        afterFollowUp(s, t);
      }
      return;
    }
    s.v3.followUpQ = null;
  }
  if (s.followUps.nextAt !== null) {
    if (t.at >= s.followUps.nextAt) afterFollowUp(s, t);
    return;
  }
  // v0.3 (wave 9, decision 4): silence never closes a follow-up with the acknowledgement.
  if (s.v3.on) {
    followUpTickV3(s, t);
    return;
  }
  const open = s.pending === 'followUp' || s.followUps.awaitingAsk;
  if (!open) return;
  const quiet = quietFor(s, t.at);
  // They talked it through and then stopped, but the classifier heard only thinking aloud: that
  // was the answer. Waiting on would be minutes of silence and then "let's leave that one".
  if (s.pending === 'followUp' && s.followUps.talked >= FOLLOW_UP_TALK_WORDS && quiet >= STALL_AFTER_REPLY_SEC) {
    answerFollowUp(s, t);
    return;
  }
  // A follow-up nobody takes up is left after twice the stuck time, so the interview goes on.
  if (quiet >= 2 * s.cfg.stuckAfterSec) leaveFollowUp(s, t);
}

/**
 * v0.3: nothing unprompted while the candidate holds the floor (it is decided on a later tick), then
 * first what was owed: a judge question whose line was dropped, the deferred approach question.
 */
function floorTick(s: State, t: Turn): boolean {
  if (!s.v3.on) return false;
  if (s.v3.floorOpen) return true;
  const reask = s.v3.reask;
  if (reask && s.pending === null && (s.phase === 'coding' || s.phase === 'afterDone' || s.phase === 'wrapUp')) {
    s.v3.reask = null;
    if (isFresh(s, reask.line)) {
      ask(s, t, reask.move, reask.line, reask.pending, 'none');
      return true;
    }
  }
  if (s.v3.approachFirstDue) {
    askApproachFirst(s, t);
    if (spoke(t)) return true;
  }
  return false;
}

export function onTick(s: State, t: Turn): void {
  if (floorTick(s, t)) return;
  if (s.phase === 'wrapUp') {
    wrapUpTick(s, t);
    return;
  }
  const remaining = left(s, t.at);
  if (remaining !== null) {
    if (remaining <= 0) {
      // Time is up: stop whatever was in progress and go to the self-assessment.
      startSelfAssess(s, t, 'timeUp');
      return;
    }
    checkpointTick(s, t, remaining);
    if (spoke(t)) return;
  }
  if (s.phase === 'followUp') {
    followUpTick(s, t);
    return;
  }
  // A run that passed, then quiet with no "I'm done" (wave 9, decision 5).
  if (passTick(s, t)) return;
  pipelineTick(s, t);
  if (spoke(t)) return;
  halfTimeTick(s, t);
  if (spoke(t)) return;
  stuckTick(s, t);
}
