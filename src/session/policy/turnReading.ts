// How layer 1 reads a closed candidate turn before acting on it (split out of turnRules.ts): who it
// speaks to, what pending question it can answer, and whether it stopped mid-sentence.

import type { CandidateTurn, PendingAsk, UtteranceCategory, UtteranceInfo } from '@/contracts';
import {
  asksForExample, claimClosesTurn, demandsReply, dangling, describesData, describesSteps, dontKnow, holdsFloor, isFillerOnly, trailingIntent,
} from './cues';
import { asksHint, endsInHold, flowQuestion } from './flow';
import { asksIfRight } from './goals';
import { MIN_REPLY_SEC } from './state';
import type { State } from './state';
import { META, cleanInfo, effectiveCategory } from './utterance';

/** Turns that speak to the interviewer: they always get a reply. */
export const ADDRESSED: readonly UtteranceCategory[] = [
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'stuck', 'repeat', 'slower', 'timeAsk',
];

/** Requests about the conversation or the code: never an answer to the interviewer's question. */
export const NOT_ANSWERS: readonly UtteranceCategory[] = [...META, 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun'];

/** Categories that end or leave the approach talk: they are read as they are, never as an attempt. */
const ATTEMPT_ENDS: readonly UtteranceCategory[] = ['approach', 'complexity', 'done', 'startCoding', 'stuck', 'unsure'];

/** A line never reported as played or dropped counts as said this long after it was decided. */
export const LOST_PLAYBACK_SEC = 30;

/** How the policy reads a turn before acting on it (pure). */
export interface TurnReading {
  filler: boolean;
  info: UtteranceInfo;
  effective: UtteranceCategory;
  /** The pending question the turn can answer by timing (finished after its playback ended). */
  answerable: PendingAsk | null;
  answersPending: boolean;
  addressed: boolean;
  /** Not addressed and cut off mid-sentence (ACC-M1): no reaction to it, no next question. */
  unfinished: boolean;
  /** It follows a question the brain asked with nothing else pending (wave 6, decision 3): a reply is owed. */
  answersBrain: boolean;
  /**
   * An attempt at the steps in progress while the approach question is open (wave 8, decision 4):
   * data or a step set up, no plan or complexity yet. It is not asked again; it waits for the rest.
   */
  attempt: boolean;
  /** The turn asks for time ("let me think"), or (on an open follow-up) ends doing so: no line is owed. */
  holding: boolean;
  /**
   * Wave 10, decision 5: set when the turn is read with the model's verdict: whether that reading
   * may close the open follow-up (`closesFollowUp`). Undefined for layer 1's own reading.
   */
  brainCloses?: boolean;
}

/**
 * What the turn can answer: the pending question, if the candidate finished the turn after that
 * question's playback ended. Without 'spoken' events (an older controller) the decision time + 1 s.
 */
export function answerableAt(s: State, heard: number): PendingAsk | null {
  if (s.pending === null) return null;
  if (s.v3.on) {
    // A line whose playback was never reported (lost) cannot block the question for ever.
    const end = s.v3.pendingPlayedAt ?? s.pendingAt + LOST_PLAYBACK_SEC;
    return heard >= end ? s.pending : null;
  }
  return heard - s.pendingAt >= MIN_REPLY_SEC ? s.pending : null;
}

export function readTurn(s: State, turn: CandidateTurn, raw: UtteranceInfo, heard: number): TurnReading {
  const filler = isFillerOnly(turn.text);
  const base = cleanInfo(raw);
  const info = { ...base, text: base.text === '' ? turn.text : base.text };
  let effective = effectiveCategory(info);
  // The done veto: "I think I finished ... let me run it first" is not a submission.
  if (effective === 'done' && trailingIntent(turn.text)) effective = 'willRun';
  // Ask button / Ctrl+Enter: whatever it was taken as, it is addressed (answered as a question).
  if (turn.closedBy === 'ask' && !ADDRESSED.includes(effective)) effective = 'question';
  // Second replay of wave 12: "Can you give me a test case" is a request to the interviewer, not thinking
  // aloud; third replay: so is a demand for a verdict or a reply ("tell me whether I am right").
  if ((asksForExample(turn.text) || demandsReply(turn.text) || asksIfRight(turn.text)) && !ADDRESSED.includes(effective)) effective = 'question';
  const answerable = filler ? null : answerableAt(s, heard);
  const typedQuestion = turn.typed && /\?\s*$/.test(turn.text);
  // "Do you have another problem?" is spoken to the interviewer whatever it was taken as (wave 9, decision 3).
  // A request for time ("can I think about it for a minute?") is a hold, not a question (wave 10, review B1).
  const addressed = !filler && !holdsFloor(turn.text) && (ADDRESSED.includes(effective) || turn.closedBy === 'ask' || typedQuestion || flowQuestion(turn.text)
    // A hint request is spoken to the interviewer whatever it was taken as (wave 10b).
    || asksHint(turn.text));
  // A typed message is finished by its Send (wave 7): whatever its last word, it is answered at once.
  const unfinished = !filler && !addressed && !turn.typed && dangling(turn.text) && !finishedAnyway(s, turn.text, info, answerable);
  // "Hmm, let me think" asks for time: it is not the answer yet (wave 7, decision 1).
  // On an open follow-up, a turn that ends in a hold is a hold too (wave 9, decision 4); wave 10 (the
  // lead's addition 3) makes it general: in any phase, a turn that ends in a hold and states nothing
  // the checklist reads (no plan, complexity or case) is a hold.
  const statesNothing = info.approach === null && info.time === null && info.space === null && info.edgeIds.length === 0;
  const endsHeld = endsInHold(turn.text) && ((answerable === 'followUp' && s.phase === 'followUp') || statesNothing);
  const holding = !addressed && (holdsFloor(turn.text) || endsHeld);
  const attempt = answerable === 'approach' && approachHeardLast(s) && !addressed && !holding && !unfinished && info.approach === null
    && info.time === null && info.space === null && !ATTEMPT_ENDS.includes(effective)
    && !describesSteps(turn.text) && describesData(turn.text);
  return {
    filler,
    info,
    effective,
    answerable,
    // Half a sentence answers nothing yet: the rest of it is still to come.
    // A hint request (and "I'm stuck" on a follow-up) does not answer the open question either (wave 10b).
    answersPending: answerable !== null && !NOT_ANSWERS.includes(effective) && !unfinished && !holding && !attempt
      && !asksHint(turn.text) && !(answerable === 'followUp' && effective === 'stuck'),
    addressed,
    unfinished,
    answersBrain: !filler && !unfinished && !holding && answersBrainQuestion(s, heard),
    attempt,
    holding,
  };
}

/**
 * Decision 4 reads an attempt only into the approach question (wave 8b, verify M1): the last line
 * the candidate heard that ends in a question asked it (or asked it again). After any other
 * question ("Which part are you unsure about?") the turn answers that question and is owed its
 * reply (decision 2), never held as an attempt. A go-on or a fact asks nothing and changes nothing.
 */
function approachHeardLast(s: State): boolean {
  return s.v3.heardOtherQuestion !== true;
}

/** How long after a brain question's playback the next turn still answers it (wave 6, decision 3). */
export const BRAIN_QUESTION_SEC = 20;

/** A turn heard within BRAIN_QUESTION_SEC after the brain's question ended, with nothing else pending. */
export function answersBrainQuestion(s: State, heard: number): boolean {
  const asked = s.v3.brainAsked;
  if (asked === null || s.pending !== null) return false;
  const end = asked.playedAt ?? asked.at;
  return heard >= end && heard - end <= BRAIN_QUESTION_SEC;
}

/** The same reading with the turn taken as finished: nothing followed the half sentence (decision 1, wave 5). */
export function asFinished(read: TurnReading): TurnReading {
  return {
    ...read,
    unfinished: false,
    answersPending: read.answerable !== null && !NOT_ANSWERS.includes(read.effective) && !read.attempt,
  };
}

/**
 * A turn that reads as cut off but is an answer all the same (review M1): in the wrap-up a short
 * "no" is the answer, "I don't know …" is one, and so is a stated complexity whose clause is complete.
 */
function finishedAnyway(s: State, text: string, info: UtteranceInfo, answerable: PendingAsk | null): boolean {
  if (s.phase === 'wrapUp' && answerable !== null) return true;
  if (dontKnow(text)) return true;
  return (info.time !== null || info.space !== null) && claimClosesTurn(text);
}

