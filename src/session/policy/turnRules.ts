// Layer 1 for one closed candidate turn (v0.3): what the interviewer does and says when no brain
// words are used. It shares the checklist and pipeline helpers with the iteration-1 'utterance'
// path but is its own route: replies are always given to an addressed turn or to an answer of the
// interviewer's own question, questions count from the end of their playback, and the interviewer
// talks about the code from the facts (crash, syntax, the line as it is now).

import { DEFAULT_ROUTING } from '@/contracts';
import type { CandidateTurn, CodeFacts, PendingAsk, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { askComplexityLine, noCodeYetLine, timeAnswerLine } from '../lines';
import { onApproach, onStartCoding } from './approach';
import { commitApproach, recordClaims, recordVerify } from './checks';
import { approachCue, claimClosesTurn, dangling, defers, dontKnow, frustrated, isFillerOnly, shortYes, trailingIntent } from './cues';
import { onDone } from './done';
import { afterPass, deferQuestion, deferrable, dontKnowAfterPass, parkComplexity } from './parking';
import { giveHint } from './hints';
import { advance } from './pipeline';
import { MIN_REPLY_SEC, approachKey, isComplexityAsk, left, markActivity, setPending } from './state';
import type { State } from './state';
import { DEICTIC_LINE, answerCode, bannedNow, checkIdea, encourageAllowed, failingReply, rephraseLast, reword } from './talk';
import { ENCOURAGE, GO_ON, GO_ON_SHORT, REASK, RUN_IT, TESTS_RUNNING, THANKS_TRACE, offersRerun, testsRanLine } from './talkLines';
import { act, say, spoke } from './turn';
import type { Turn } from './turn';
import {
  META, answerQuestion, cleanInfo, complexityWanted, effectiveCategory, goingAlong, has, isSolid, onComplexityTalk,
  onStuck, recordSideInfo, replyToFollowUp, tagFor,
} from './utterance';
import { afterWrapComplexity, askLastQuestions, finish } from './wrap';
import { ASK_COMPLEXITY_REACT } from './talkLines';
import { variant } from './v3state';

/** Turns that speak to the interviewer: they always get a reply. */
export const ADDRESSED: readonly UtteranceCategory[] = [
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'stuck', 'repeat', 'slower', 'timeAsk',
];

/** Requests about the conversation or the code: never an answer to the interviewer's question. */
const NOT_ANSWERS: readonly UtteranceCategory[] = [...META, 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun'];

/**
 * A decided line that the controller never reported as played or dropped counts as said this long
 * after it was decided (longer than any line plays plus the 20 s unprompted give-up).
 */
export const LOST_PLAYBACK_SEC = 30;

/**
 * The silence the turn assembler waits out after a dangling sentence. A cut-off turn closed sooner
 * (the assembler took it for finished) may be a pause to think: "Go on." would talk into it (review m1).
 */
const DANGLING_WAIT_SEC = DEFAULT_ROUTING.floor.danglingMs / 1000;

/** "Is this line right?", "something wrong with my line": the turn asks about the line, it does not state. */
const ASKS = /\?\s*$|^\s*(?:(?:so|and|okay|ok|um|uh)[\s,]+)*(?:what|why|how|where|which|is|are|does|do|did|can|could|should|would|any)\b|\b(?:something|anything) wrong\b|\bwrong with\b/i;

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
  const answerable = filler ? null : answerableAt(s, heard);
  const typedQuestion = turn.typed && /\?\s*$/.test(turn.text);
  const addressed = !filler && (ADDRESSED.includes(effective) || turn.closedBy === 'ask' || typedQuestion);
  const unfinished = !filler && !addressed && dangling(turn.text) && !finishedAnyway(s, turn.text, info, answerable);
  return {
    filler,
    info,
    effective,
    answerable,
    // Half a sentence answers nothing yet: the rest of it is still to come.
    answersPending: answerable !== null && !NOT_ANSWERS.includes(effective) && !unfinished,
    addressed,
    unfinished,
  };
}

/** The same reading with the turn taken as finished: nothing followed the half sentence (decision 1, wave 5). */
export function asFinished(read: TurnReading): TurnReading {
  return {
    ...read,
    unfinished: false,
    answersPending: read.answerable !== null && !NOT_ANSWERS.includes(read.effective),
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

/** Layer 1's move for the turn. `value` is the value they said their code returns, if any. */
export function onTurnRules(
  s: State, t: Turn, turn: CandidateTurn, read: TurnReading, facts: CodeFacts, value: string | null,
): void {
  const { info } = read;
  let effective = read.effective;
  const pending = read.answerable;
  const stated = info.time !== null || info.space !== null;
  markActivity(s, t.at);
  if (!NOT_ANSWERS.includes(effective) || (stated && complexityWanted(s))) s.lastTalkAt = t.heard;
  t.out.tag = tagFor(info, effective);
  const names = s.problem.hidden.approaches.map((a) => a.name);
  if (info.approach !== null || has(info, 'approach') || approachCue(turn.text, names)) s.v3.approachTalk = true;

  // Frustration gets one short encouragement per 180 s, and nothing else happens. A question asked
  // in the same breath ("this is so frustrating, what is wrong with line 10") is answered instead:
  // reply-always wins over the encouragement (lead decision, v0.3 integration).
  if (frustrated(turn.text) && !read.addressed && encourageAllowed(s, t.at)) {
    s.v3.lastEncourageAt = t.at;
    say(s, t, 'encourage', variant(s.v3, 'encourage', ENCOURAGE), 'none');
    return;
  }
  if (effective === 'repeat' || effective === 'slower') {
    act(s, t, 'repeat');
    t.out.replayRate = effective === 'slower' ? 0.8 : 1;
    return;
  }
  if (effective === 'howToSay') return;
  s.lastSpokeAt = t.heard;
  if (read.unfinished) {
    // Cut off mid-sentence (ACC-M1): nothing about what was half said, and no next question.
    // What was said still counts, silently: the plan named so far and a complexity already stated
    // (review m2), so the next turn does not have to say it again.
    if (s.phase === 'discussing' && isSolid(info.approach) && info.approach) {
      s.discussed = true;
      commitApproach(s, t, info.approach, { cover: true });
    }
    if (stated) recordClaims(s, t, { time: info.time, space: info.space });
    // Only after the long silence of a dangling sentence does a short "go on" invite the rest, when
    // a question of ours is waiting for it. Closed sooner, it may be a pause to think: stay quiet.
    if (pending !== null && t.at - t.heard >= DANGLING_WAIT_SEC) {
      say(s, t, 'ack', variant(s.v3, 'goOnShort', GO_ON_SHORT, s.v3.recent), 'none');
    }
    return;
  }
  if (pending === 'checkIn' && effective === 'smallTalk') setPending(s, null, t.at);
  recordSideInfo(s, t, info, effective, pending);

  switch (effective) {
    case 'timeAsk':
      say(s, t, 'timeAnswer', timeAnswerLine(left(s, t.at)), 'none');
      return;
    case 'question':
      answerQuestion(s, t, !has(info, 'approach') || info.edgeIds.length > 0);
      return;
    case 'codeQuestion':
      answerCode(s, t, facts, turn.text);
      return;
    case 'checkIdea':
      checkIdea(s, t);
      return;
    case 'clarifyLast':
      rephraseLast(s, t);
      return;
    case 'willRun':
      say(s, t, 'ack', runItReply(s, facts), 'none');
      return;
    default:
  }
  // "Shall we run it again?" "Yes.": they wait for the run, so "go on" would leave them stuck (review m2).
  if (shortYes(turn.text) && offersRerun(s.v3.lastSpokenLine ?? s.lastSay)) {
    say(s, t, 'ack', runItReply(s, facts), 'none');
    return;
  }
  if (s.phase === 'wrapUp') {
    if (s.v3.wrapComplexity !== null && isComplexityAsk(pending)) {
      // The wrap-up's one complexity question (decision 7): any answer, "I don't know" too, is taken.
      recordClaims(s, t, { time: info.time, space: info.space });
      afterWrapComplexity(s, t);
    } else if (pending === 'selfAssess') {
      t.out.tag = 'self-assessment';
      askLastQuestions(s, t);
    } else if (effective === 'unsure') {
      if (pending === 'questions') answerQuestion(s, t, false);
      else t.out.askChip = true;
    } else if (pending === 'questions') {
      finish(s, t, true);
    }
    return;
  }
  // "Let me think about it later": the question is let go, not answered with "go on" (m3). A turn
  // that also names a plan or a case answers first and defers only the details (review m1).
  const saysMore = stated || info.approach !== null || info.edgeIds.length > 0;
  if (!read.addressed && !saysMore && deferrable(pending) && s.phase !== 'followUp' && defers(turn.text)) {
    deferQuestion(s, t, pending);
    return;
  }
  if (effective === 'unsure') {
    if (stated && complexityWanted(s)) {
      onComplexityTalk(s, t, s.pending);
      return;
    }
    if (pending === null) {
      t.out.askChip = true;
      return;
    }
    // Said after the question was heard: whatever else it might be, it is their answer.
    effective = 'answer';
  }
  if (s.phase === 'followUp') {
    replyToFollowUp(s, t, info, effective, pending);
    return;
  }
  // "Something wrong with this line?" right after a line was discussed is about that line, even
  // while the crash question is open (N5), and even said over the end of that reply: not the crash again.
  // Only a question about it: "Okay, I'll change my line" is not one (review m3).
  if (s.lastMove === 'answerCode' && s.v3.lastCodeLine && DEICTIC_LINE.test(turn.text) && ASKS.test(turn.text)) {
    answerCode(s, t, facts, turn.text);
    return;
  }
  // Whatever else it is (stuck, a new idea), an answer about the failing input gets the crash facts.
  if (pending === 'failingInput' && effective !== 'done') {
    onTalkTurn(s, t, info, effective, pending, value, facts.changedSinceJudge);
    return;
  }
  switch (effective) {
    case 'done': {
      const outcome = onDone(s, t, true);
      if (outcome === 'judge') return;
      if (outcome === 'ignored') {
        t.out.tag = 'thinking aloud';
        if (!s.everEdited) say(s, t, 'ack', noCodeYetLine(), 'none');
      }
      break;
    }
    case 'approach':
      onApproachTurn(s, t, info, pending, stated);
      break;
    case 'startCoding':
      onStartCoding(s, t);
      break;
    case 'stuck':
      if (afterPass(s.phase) && isComplexityAsk(pending)) dontKnowAfterPass(s, t, pending);
      else onStuck(s, t, pending);
      break;
    default:
      onTalkTurn(s, t, info, effective, pending, value, facts.changedSinceJudge);
  }
  if (!spoke(t) && stated && complexityWanted(s)) onComplexityTalk(s, t, s.pending);
}

/**
 * "Let me run it": go ahead, unless the tests are running right now or already ran on this very
 * code (N10): then say so, with the result, instead of sending them to run it.
 */
function runItReply(s: State, facts: CodeFacts): string {
  if (s.judge.waitingSince !== null) return TESTS_RUNNING;
  const last = s.v3.lastJudge?.summary;
  if (last && !facts.changedSinceJudge && last.error === null) return testsRanLine(last.passed, last.total);
  return variant(s.v3, 'runIt', RUN_IT, s.v3.recent, bannedNow(s, RUN_IT));
}

function onApproachTurn(s: State, t: Turn, info: UtteranceInfo, pending: PendingAsk | null, stated: boolean): void {
  // The same plan again while the complexity question it led to is still open: keep waiting for it.
  const same = info.approach === null || (s.approach !== null && approachKey(s.approach) === approachKey(info.approach));
  if (s.gate !== null && isComplexityAsk(s.pending) && !stated && same) {
    s.discussed = true;
    return;
  }
  if (stated && complexityWanted(s) && !isSolid(info.approach)) return;
  onApproach(s, t, info.approach, has(info, 'startCoding'), pending);
  // React to the idea before asking for the next thing.
  if (t.out.move === 'askComplexity' && t.out.say === askComplexityLine('both', false)) {
    reword(s, t, variant(s.v3, 'askComplexityReact', ASK_COMPLEXITY_REACT, s.v3.recent));
  }
}

/** Answers to the interviewer's own questions always get words (reply-always). */
function onTalkTurn(
  s: State, t: Turn, info: UtteranceInfo, effective: UtteranceCategory, pending: PendingAsk | null, value: string | null,
  stale: boolean,
): void {
  const stated = info.time !== null || info.space !== null;
  const asked = isComplexityAsk(pending) || pending === 'confirmComplexity';
  const traced = has(info, 'tracing');
  const along = goingAlong(info.text) && !traced && info.edgeIds.length === 0;
  // An answer about the failing input is answered as that, whatever else it mentions.
  if (pending === 'failingInput' && !along && !complexityWanted(s)) {
    if (!traced && s.v3.failAnswers === 0) recordVerify(s, t, `traced ${s.judge.failInput ?? 'an example'} when asked`, 'interviewer');
    failingReply(s, t, value, stale);
    return;
  }
  if (effective === 'complexity' || (stated && complexityWanted(s))) {
    onComplexityTalk(s, t, stated ? s.pending : pending);
    return;
  }
  // A bare answer does not settle a complexity question (ACC-M1): only a stated complexity does,
  // or "I don't know", which lets the question go until the code passes (decision 4).
  if (asked && effective === 'answer' && dontKnow(info.text)) {
    // After the pass there is nothing to park it for (decision 7).
    if (afterPass(s.phase)) {
      dontKnowAfterPass(s, t, pending);
      return;
    }
    setPending(s, null, t.at);
    if (s.gate) onComplexityTalk(s, t, null);
    if (!spoke(t)) parkComplexity(s, t);
    return;
  }
  switch (pending) {
    case 'checkIn':
      giveHint(s, t);
      return;
    case 'failingInput':
      say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
      return;
    case 'walkthrough':
    case 'otherCases':
      if (along) {
        say(s, t, 'ack', variant(s.v3, 'goOn', GO_ON, s.v3.recent), 'none');
        return;
      }
      setPending(s, null, t.at);
      if (s.phase === 'afterDone') advance(s, t, 'answer');
      if (!spoke(t)) say(s, t, 'ack', variant(s.v3, 'thanks', THANKS_TRACE, s.v3.recent), 'none');
      return;
    case 'optimize':
      setPending(s, null, t.at);
      say(s, t, 'ack', (REASK.optimize ?? ['Okay, take your time.'])[0] ?? 'Okay, take your time.', 'none');
      return;
    case 'approach': {
      // Not a plan we could place: ask for the steps again, with an acknowledgement.
      const options = REASK.approach ?? [];
      if (options.length > 0) {
        say(s, t, 'react', variant(s.v3, 'reaskApproach', options, s.v3.recent), 'none');
        setPending(s, 'approach', t.at);
      }
      return;
    }
    default:
  }
}
