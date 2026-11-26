// Layer 1 for one closed candidate turn (v0.3): what the interviewer does and says when no brain
// words are used. It shares the checklist and pipeline helpers with the iteration-1 'utterance'
// path but is its own route: replies are always given to an addressed turn or to an answer of the
// interviewer's own question, questions count from the end of their playback, and the interviewer
// talks about the code from the facts (crash, syntax, the line as it is now).

import { DEFAULT_ROUTING } from '@/contracts';
import type { CandidateTurn, CodeFacts, PendingAsk, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { askComplexityLine, noCodeYetLine, timeAnswerLine } from '../lines';
import { isSubstantial, onApproach, onStartCoding } from './approach';
import { commitApproach, recordClaims, recordVerify } from './checks';
import { approachCue, asksForExample, bareOffer, bareYes, defers, demandsReply, describesSteps, willFix, dontKnow, frustrated, shortYes, statesFix } from './cues';
import { onDone } from './done';
import { asksHint, claimsItWorks, flowQuestion, flowReply, followUpTurn, hintOnFollowUp, noteHold, worksReply } from './flow';
import { asksIfRight } from './goals';
import { afterPass, deferQuestion, deferrable, dontKnowAfterPass, parkComplexity } from './parking';
import { giveHint } from './hints';
import { advance } from './pipeline';
import { approachKey, isComplexityAsk, left, markActivity, setPending } from './state';
import type { State } from './state';
import { ADDRESSED as ADDRESSED_CATS, NOT_ANSWERS } from './turnReading';
import type { TurnReading } from './turnReading';
import { DEICTIC_LINE, answerCode, askComplexityReact, bannedNow, checkIdea, encourageAllowed, failingReply, rephraseLast, reword } from './talk';
import { CHECK_IN_START, CHECK_IN_STEP, CHECK_IN_WHAT, ENCOURAGE, FIX_GO_AHEAD, GO_AHEAD_FIX, GO_ON, GO_ON_SHORT, OFFER_REPLY, REASK, RUN_IT, TESTS_RUNNING, THANKS_TRACE, offersRerun, testsRanLine } from './talkLines';
import { act, ask, say, spoke } from './turn';
import type { Turn } from './turn';
import {
  answerQuestion, complexityWanted, goingAlong, has, isSolid, onComplexityTalk,
  onStuck, recordSideInfo, replyToFollowUp, tagFor,
} from './utterance';
import { afterWrapComplexity, askLastQuestions, carryFollowUp, finish, followUpDue } from './wrap';
import { CARRY_FOLLOW_UP, FOLLOW_UP_CARRY_SEC, NOT_QUITE_FOLLOW_UP } from './flowLines';
import { ASK_COMPLEXITY_REACT } from './talkLines';
import { variant } from './v3state';

/**
 * The silence the turn assembler waits out after a dangling sentence. A cut-off turn closed sooner
 * (the assembler took it for finished) may be a pause to think: "Go on." would talk into it (review m1).
 */
const DANGLING_WAIT_SEC = DEFAULT_ROUTING.floor.danglingMs / 1000;

/** "Is this line right?", "something wrong with my line": the turn asks about the line, it does not state. */
const ASKS = /\?\s*$|^\s*(?:(?:so|and|okay|ok|um|uh)[\s,]+)*(?:what|why|how|where|which|is|are|does|do|did|can|could|should|would|any)\b|\b(?:something|anything) wrong\b|\bwrong with\b/i;

/**
 * Wave 12, P5: on "any questions for me?" they have nothing more: "no", "no, thanks", "that's all",
 * "did we finish?", "is it over?", "are we done?". A question with content ("no, but how would…") is not.
 */
/**
 * The turn asks something that is owed an answer: a question, a verdict, an example (fifth replay of
 * wave 12: a carried follow-up must not take that answer's place). "Did we finish?" is not one: its
 * answer is the next step.
 */
export function wantsAnswer(effective: UtteranceCategory, text: string): boolean {
  if (flowQuestion(text)) return false;
  return ANSWER_WANTED.includes(effective) || asksIfRight(text) || demandsReply(text) || asksForExample(text);
}
const ANSWER_WANTED: readonly UtteranceCategory[] = ['question', 'codeQuestion', 'checkIdea', 'clarifyLast'];

export function nothingMore(text: string): boolean {
  const p = text.trim().replace(/[‘’]/g, "'");
  if (/\b(?:did|have|are) we (?:finish|finished|done|end|ended)\b|\bis (?:it|this|that|the interview) (?:over|done|finished)\b|\bare we done\b/i.test(p)) return true;
  if (/\b(?:how|what|why|which|where|when|could|can|would)\b/i.test(p)) return false;
  return /^\s*(?:(?:um+|uh+|so|well|okay|ok|oh)[\s,]+)*(?:no|nope|nah|not really|nothing|none)\b/i.test(p)
    || /\b(?:that'?s (?:all|it)|nothing (?:more|else)|no (?:more )?questions|i'?m good|i'?m fine|all good)\b/i.test(p);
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
  if (bareOffer(turn.text) && info.approach === null && !stated) {
    // Wave 6, decision 5: an offer, not a question for the clarifier. The approach question waits.
    // An offer followed by the idea itself is the idea (review Major 1): it goes on as usual.
    if (s.phase === 'discussing' && !s.checklist.approach) ask(s, t, 'ack', OFFER_REPLY, 'approach', 'none');
    else say(s, t, 'ack', OFFER_REPLY, 'none');
    return;
  }

  // Wave 12, P5 (hybrid): "did we finish?", "no, that's all" on "any questions for me?": the goodbye.
  if (s.hybridNow === true && s.phase === 'wrapUp' && pending === 'questions' && nothingMore(turn.text)) {
    t.out.tag = 'wrap-up';
    finish(s, t, true);
    return;
  }
  // Wave 12, P4 (hybrid): "am I right?", "did I code it right?" on the open follow-up is answered,
  // never left or hinted; the follow-up stays open until the answer is judged.
  if (s.hybridNow === true && pending === 'followUp' && s.phase === 'followUp' && asksIfRight(turn.text) && !asksHint(turn.text)) {
    t.out.tag = 'follow-up';
    answerQuestion(s, t, false);
    return;
  }
  // Fourth replay of wave 12: the next follow-up is due and the candidate keeps the floor. A turn
  // owed a reply, or any turn once it has waited FOLLOW_UP_CARRY_SEC, carries it; "did we finish?"
  // hears "not quite" (a hold still gets its time).
  // Fifth replay: a turn that asks something is answered first; the model's answer carries the
  // follow-up after it (supervise.ts), and without the model's words the next turn carries it.
  if (followUpDue(s) && !read.holding && !wantsAnswer(effective, turn.text)) {
    const owed = read.addressed || read.answersPending || read.answersBrain || s.v3.owedReply;
    const waited = t.at - (s.followUps.dueAt ?? t.at) >= FOLLOW_UP_CARRY_SEC;
    if (owed || waited) {
      t.out.tag = 'follow-up';
      carryFollowUp(s, t, flowQuestion(turn.text) ? NOT_QUITE_FOLLOW_UP : CARRY_FOLLOW_UP);
      return;
    }
  }
  // Wave 9, decision 3: a question about the interview's flow never goes to the clarifier; and
  // decision 5: "it works" while coding is told how to submit it.
  if (flowQuestion(turn.text)) {
    if (flowReply(s, t)) return;
    // Wave 10 (review B2): never the clarifier. The wrap-up takes it as its answer; elsewhere the
    // reply-always rule answers ("The tests are still running.").
    if (s.phase !== 'wrapUp') return;
    effective = 'answer';
  }
  if (pending === 'followUp' && hintOnFollowUp(s, t, turn.text)) return;
  // "…would that work?" on the open follow-up is its answer, not a plan to check (review M4).
  if (pending === 'followUp' && s.phase === 'followUp' && effective === 'checkIdea') effective = 'answer';
  // "Can I think about it for a minute?" taken as a question is a hold all the same (review B1).
  if (read.holding && ADDRESSED_CATS.includes(effective)) {
    noteHold(s, t);
    return;
  }
  if (claimsItWorks(turn.text) && worksReply(s, t)) return;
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
      rephraseLast(s, t, turn.text);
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
  // "Hmm, let me think": they asked for time. No line, and the open question stays open (decision 1, wave 7).
  // On a follow-up the wait for its answer starts again from the hold (wave 9, decision 4).
  if (read.holding) {
    noteHold(s, t);
    return;
  }
  // Data or a step set up while the approach question is open: the attempt goes on (wave 8, decision 4).
  if (read.attempt) return;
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
    if (pending === 'followUp') followUpTurn(s, t, info, effective, read.brainCloses);
    else replyToFollowUp(s, t, info, effective, pending);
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
    // "Okay, I'll fix it": they go to the code. The crash again would talk past them (decision 6).
    if (willFix(turn.text)) {
      say(s, t, 'ack', variant(s.v3, 'goAheadFix', GO_AHEAD_FIX, s.v3.recent), 'none');
      return;
    }
    // "I will change the size to amount plus one": the change is stated (wave 7, item 4). Asking
    // what they would change would ask what they just said: a go-ahead, and nothing left pending.
    if (statesFix(turn.text)) {
      setPending(s, null, t.at);
      say(s, t, 'ack', FIX_GO_AHEAD, 'none');
      return;
    }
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

/** The editor holds more than the starter code. */
function hasOwnCode(s: State): boolean {
  return s.codeSize !== null && isSubstantial(s, s.codeSize.lines, s.codeSize.chars);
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
    failingReply(s, t, value, stale, info.text);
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
      // "Yes" to "Want to talk me through where you're stuck?" before any code (m4): no verdict on
      // work we have not seen; ask what they are thinking about. The check-in stays open.
      if (bareYes(info.text) && !hasOwnCode(s)) {
        // A second bare yes would get the same line again, which is not said twice: silence (review m1).
        if (s.lastSay === CHECK_IN_WHAT) ask(s, t, 'react', CHECK_IN_STEP, 'checkIn', 'none');
        else if (s.lastSay === CHECK_IN_STEP) {
          setPending(s, null, t.at);
          say(s, t, 'react', CHECK_IN_START, 'none');
        } else ask(s, t, 'react', CHECK_IN_WHAT, 'checkIn', 'none');
        return;
      }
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
      // Steps told without a technique name are an attempt (m3): the walkthrough, then the complexity.
      if (describesSteps(info.text)) {
        s.v3.approachTalk = true;
        if (!s.ideaWalkAsked) onApproach(s, t, null, false, pending);
        else {
          setPending(s, null, t.at);
          askComplexityReact(s, t);
        }
        return;
      }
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
