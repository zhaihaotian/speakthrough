// What the interviewer does with one finished utterance (SPEC 4.3). The AI layer has already said
// what kind of utterance it is; here that label, the checklist and whatever the interviewer is
// waiting for decide the move. Most of the time the right move is to stay silent and listen.

import { UTTERANCE_CATEGORIES } from '@/contracts';
import type { ApproachMatch, ApproachQuality, PendingAsk, UtteranceCategory, UtteranceInfo } from '@/contracts';
import { normalizeBigO } from '@/shared/bigO';
import { takeYourTimeLine, timeAnswerLine } from '../lines';
import { maybeChallenge, onApproach, onStartCoding, releaseGate } from './approach';
import { coverClarify, edgeShortLabel, recordClaims, recordEdges, recordVerify } from './checks';
import { giveHint } from './hints';
import { onDone } from './done';
import { advance } from './pipeline';
import {
  AFTER_ACK_SEC, ANSWER_GRACE_SEC, MIN_REPLY_SEC, SAME_TURN_SEC, WRAP_REPLY_SEC, isComplexityAsk, left, markActivity,
  setPending,
} from './state';
import type { EdgeHow, State } from './state';
import { act, effect, say, spoke } from './turn';
import type { Turn } from './turn';
import { answerFollowUp, askLastQuestions, finish, leaveFollowUp } from './wrap';

const QUALITIES: readonly ApproachQuality[] = ['optimal', 'better', 'brute', 'wrong', 'unclear'];

/** Requests about the conversation itself; they never count as an answer to anything. */
export const META: readonly UtteranceCategory[] = ['repeat', 'slower', 'howToSay', 'timeAsk', 'question', 'unsure'];

const TAGS: Record<UtteranceCategory, string> = {
  question: 'question',
  approach: 'approach',
  complexity: 'complexity',
  edgeCase: 'edge case',
  tracing: 'tracing',
  startCoding: 'starting to code',
  thinking: 'thinking aloud',
  done: 'done coding',
  stuck: 'stuck',
  repeat: 'repeat request',
  slower: 'repeat request',
  timeAsk: 'question',
  howToSay: 'English help',
  answer: 'answer',
  smallTalk: 'small talk',
  unsure: 'not sure it was a question',
  // v0.3 layer-1 categories (cue rules and the brain produce them; turnRules.ts acts on them).
  codeQuestion: 'question about the code',
  checkIdea: 'checking an idea',
  clarifyLast: 'asked what I meant',
  willRun: 'about to run it',
};

function cleanBigO(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text === '' || text.length > 40) return null;
  return normalizeBigO(text) ?? text;
}

function cleanApproach(raw: unknown): ApproachMatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, quality } = raw as Partial<ApproachMatch>;
  if (!quality || !QUALITIES.includes(quality)) return null;
  return { id: typeof id === 'string' && id !== '' ? id : null, quality };
}

/** The info was assembled from model output: bring it to the shape the contract promises. */
export function cleanInfo(raw: UtteranceInfo): UtteranceInfo {
  const known = (c: unknown): c is UtteranceCategory => UTTERANCE_CATEGORIES.includes(c as UtteranceCategory);
  // Nothing usable at all is heard as thinking aloud: a throw here would stop the interview.
  const info: Partial<UtteranceInfo> = raw && typeof raw === 'object' ? raw : {};
  return {
    text: typeof info.text === 'string' ? info.text : '',
    category: known(info.category) ? info.category : 'thinking',
    also: Array.isArray(info.also) ? info.also.filter(known) : [],
    approach: cleanApproach(info.approach),
    time: cleanBigO(info.time),
    space: cleanBigO(info.space),
    edgeIds: Array.isArray(info.edgeIds) ? info.edgeIds.filter((id) => typeof id === 'string') : [],
  };
}

export function has(info: UtteranceInfo, category: UtteranceCategory): boolean {
  return info.category === category || info.also.includes(category);
}

/** How much was said. Only its size matters, and only up to a point (the text can be anything). */
export function wordCount(text: string): number {
  return text.slice(0, 2000).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Words that agree to do something without doing any of it yet: "Sure.", "Okay, let me.", "Yes." */
const GOING_ALONG: ReadonlySet<string> = new Set([
  'sure', 'okay', 'ok', 'yes', 'yeah', 'yep', 'yup', 'alright', 'right', 'of', 'course', 'let', 'me', "let's", 'lets',
  'see', 'so', 'um', 'uh', 'hmm', 'absolutely', 'definitely', 'certainly',
]);

/**
 * A short yes to "walk me through it" or "any other cases?" comes before the walkthrough or the
 * cases: it is not the reply itself, and must not close the request (or the interviewer would
 * jump ahead just as they start). Anything with content in it still is the reply.
 */
export function goingAlong(text: string): boolean {
  const words = text.slice(0, 200).toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[a-z']+/g) ?? [];
  return words.length > 0 && words.length <= 4 && words.every((w) => GOING_ALONG.has(w));
}

/** The interviewer is waiting to hear a complexity: it was asked for, questioned, or the go-ahead hangs on it. */
export function complexityWanted(s: State): boolean {
  return isComplexityAsk(s.pending) || s.pending === 'confirmComplexity' || s.gate !== null;
}

/**
 * What the utterance is acted on as. The classifier's primary category leads, with two promotions
 * that do not depend on which half of a sentence it happened to put first: "…that's O(n). I'm
 * done." is done, and "Probably. Let me code the brute force first" is about the approach.
 */
export function effectiveCategory(info: UtteranceInfo): UtteranceCategory {
  const primary = info.category;
  if (META.includes(primary)) return primary;
  if (has(info, 'done')) return 'done';
  // Stuck is a request for help; thinking aloud is not addressed to the interviewer at all.
  if (primary === 'stuck' || primary === 'thinking') return primary;
  if (primary === 'approach' || (info.also.includes('approach') && info.approach !== null)) return 'approach';
  if (has(info, 'startCoding')) return 'startCoding';
  return primary;
}

export function tagFor(info: UtteranceInfo, effective: UtteranceCategory): string {
  if (effective !== 'approach') return TAGS[effective];
  // The tag is shown to the candidate: an approach that does not hold up is just "approach".
  if (info.approach?.quality === 'optimal') return 'approach · optimal';
  if (info.approach?.quality === 'brute') return 'approach · brute force';
  if (info.approach?.quality === 'better') return 'approach · can be improved';
  return TAGS.approach;
}

/**
 * Answers a question (the controller produces the words). `aboutProblem` is false for "should I use
 * a hash map?": that asks for approval of an idea, and is answered without counting as clarifying.
 */
export function answerQuestion(s: State, t: Turn, aboutProblem = true): void {
  // Questions about the problem are what "clarified" means; "how did I do?" at the end is not one.
  const working = s.phase === 'discussing' || s.phase === 'coding' || s.phase === 'afterDone';
  if (working && aboutProblem) coverClarify(s, t);
  act(s, t, 'answer');
  effect(t, 'answerQuestion');
  // The silence that ends the wrap-up starts after the answer has been spoken.
  if (s.phase === 'wrapUp') s.pendingAt = t.at + ANSWER_GRACE_SEC;
}

/** Recorded whatever the primary category: complexity stated, edge cases raised, tracing. */
export function recordSideInfo(s: State, t: Turn, info: UtteranceInfo, effective: UtteranceCategory, pending: PendingAsk | null): void {
  // During a follow-up or the wrap-up they are talking about something else than their solution.
  if (s.phase === 'followUp' || s.phase === 'wrapUp') return;
  recordClaims(s, t, { time: info.time, space: info.space });
  let how: EdgeHow = s.phase === 'coding' || s.phase === 'afterDone' ? 'coding' : 'raised';
  if (effective === 'question') how = 'asked';
  else if (pending === 'otherCases') how = 'whenAsked';
  recordEdges(s, t, info.edgeIds, how);
  if (!has(info, 'tracing')) return;
  const prompted = pending === 'walkthrough' || pending === 'failingInput';
  const edge = info.edgeIds.map((id) => edgeShortLabel(s, id)).find((label) => label !== null);
  const what = (pending === 'failingInput' ? s.judge.failInput : null) ?? edge ?? 'an example';
  recordVerify(s, t, `traced ${what} ${prompted ? 'when asked' : 'yourself'}`, prompted ? 'interviewer' : 'candidate');
}

/**
 * What this utterance can be an answer to: the pending question, unless it was said before that
 * question could have been heard. Judged by when the candidate finished saying it (`heardAt`), not
 * by when the event arrives: an utterance waits for the classifier and for the interviewer's own
 * line, so by the time it is dispatched a question it never heard may be pending.
 */
function answerable(s: State, t: Turn): PendingAsk | null {
  const pending = s.pending;
  if (pending === null) return null;
  const sinceAsked = t.heard - s.pendingAt;
  if (sinceAsked < MIN_REPLY_SEC) return null;
  if (pending === 'selfAssess' || pending === 'questions') {
    // Here a stray sentence would end the interview, so the bar is higher: a clear gap after the
    // question, and, when the question reacted to their own words, a pause since their last
    // sentence (or it is the same turn going on). A question raised by End or the clock cannot be
    // "continued": their next sentence is the answer.
    if (sinceAsked < WRAP_REPLY_SEC) return null;
    if (s.pendingFor !== null && t.heard - s.lastSpokeAt < SAME_TURN_SEC) return null;
  }
  return pending;
}

export function onUtterance(s: State, t: Turn, raw: UtteranceInfo): void {
  const info = cleanInfo(raw);
  const effective = effectiveCategory(info);
  const stated = info.time !== null || info.space !== null;
  markActivity(s, t.at);
  // What can count as "they did reply": not a request about the conversation itself, unless it
  // also gives the complexity the interviewer is waiting for ("O(k), right?").
  if (!META.includes(effective) || (stated && complexityWanted(s))) s.lastTalkAt = t.heard;
  t.out.tag = tagFor(info, effective);

  if (effective === 'repeat' || effective === 'slower') {
    act(s, t, 'repeat');
    t.out.replayRate = effective === 'slower' ? 0.8 : 1;
    return;
  }
  // Help with English is the coach's business; the interviewer does not hear it.
  if (effective === 'howToSay') return;

  const pending = answerable(s, t);
  s.lastSpokeAt = t.heard;
  // A check-in is a one-shot: whatever they say next, it is no longer waiting. Something said
  // before it could be heard is not "next": their reply is still to come, and it earns the hint.
  if (pending === 'checkIn') setPending(s, null, t.at);
  recordSideInfo(s, t, info, effective, pending);

  if (effective === 'timeAsk') {
    say(s, t, 'timeAnswer', timeAnswerLine(left(s, t.at)), 'none');
    return;
  }
  if (effective === 'question') {
    // A question that also proposes an idea is about the approach, unless it names a case to handle.
    answerQuestion(s, t, !has(info, 'approach') || info.edgeIds.length > 0);
    return;
  }
  if (s.phase === 'wrapUp') {
    // Anything that is not a question moves the wrap-up along. After "any questions for me?" a
    // line that may be one (unpunctuated questions often come out as unsure) gets the chip, not a
    // goodbye; if nothing follows, the silence ends the interview as usual.
    if (pending === 'selfAssess') {
      t.out.tag = 'self-assessment';
      askLastQuestions(s, t);
    } else if (effective === 'unsure') {
      t.out.askChip = true;
    } else if (pending === 'questions') {
      finish(s, t, true);
    }
    return;
  }
  // The classifier gets about one line in four wrong. A sentence that states the complexity the
  // interviewer is waiting for is the answer to that, whatever label the rest of it earned:
  // leaving the question open would mean a long silence and then moving on as if nobody had spoken.
  if (effective === 'unsure') {
    if (stated && complexityWanted(s)) {
      t.out.tag = TAGS.complexity;
      onComplexityTalk(s, t, s.pending);
      return;
    }
    if (pending === 'followUp') s.followUps.talked += wordCount(info.text);
    t.out.askChip = true;
    return;
  }
  if (s.phase === 'followUp') {
    replyToFollowUp(s, t, info, effective, pending);
    return;
  }

  switch (effective) {
    case 'done': {
      const outcome = onDone(s, t, true);
      if (outcome === 'judge') return;
      // Not a submission at all (no code yet): then it was only talk.
      if (outcome === 'ignored') t.out.tag = TAGS.thinking;
      break;
    }
    case 'approach':
      // "It's O(n) because…" heard as an idea nobody can place is not a new idea to walk through.
      if (stated && complexityWanted(s) && !isSolid(info.approach)) break;
      onApproach(s, t, info.approach, has(info, 'startCoding'), pending);
      break;
    case 'startCoding':
      onStartCoding(s, t);
      break;
    case 'stuck':
      onStuck(s, t, pending);
      break;
    default:
      onTalk(s, t, info, effective, pending);
  }
  if (!spoke(t) && stated && complexityWanted(s)) {
    if (effective !== 'complexity') t.out.tag = TAGS.complexity;
    onComplexityTalk(s, t, s.pending);
  }
}

export function isSolid(match: ApproachMatch | null): boolean {
  return match?.quality === 'optimal' || match?.quality === 'better' || match?.quality === 'brute';
}

export function replyToFollowUp(
  s: State, t: Turn, info: UtteranceInfo, effective: UtteranceCategory, pending: PendingAsk | null,
): void {
  if (pending !== 'followUp') {
    // Still finishing the last answer: the next question waits until they are done.
    if (s.followUps.nextAt !== null) s.followUps.nextAt = Math.max(s.followUps.nextAt, t.at + AFTER_ACK_SEC);
    return;
  }
  // "Hmm, let me think" is not the answer yet. A long stretch of it may be (see followUpTick).
  if (effective === 'thinking' || effective === 'smallTalk') {
    if (effective === 'thinking') s.followUps.talked += wordCount(info.text);
    return;
  }
  if (effective === 'stuck') {
    leaveFollowUp(s, t);
    return;
  }
  t.out.tag = 'follow-up';
  answerFollowUp(s, t);
}

export function onStuck(s: State, t: Turn, pending: PendingAsk | null): void {
  // "I don't know the complexity" answers the question; a hint about the algorithm would not help.
  if (isComplexityAsk(pending) || pending === 'confirmComplexity') {
    onComplexityTalk(s, t, pending);
    return;
  }
  if (s.phase === 'afterDone') {
    if (pending === 'walkthrough' || pending === 'otherCases') {
      setPending(s, null, t.at);
      advance(s, t, 'answer');
    }
    return;
  }
  giveHint(s, t);
}

/** They stated a complexity, or answered a question about it. */
export function onComplexityTalk(s: State, t: Turn, pending: PendingAsk | null): void {
  if (isComplexityAsk(pending) || pending === 'confirmComplexity') setPending(s, null, t.at);
  if (s.gate) {
    // The go-ahead (or the push) was waiting for this.
    releaseGate(s, t);
    return;
  }
  if (s.phase === 'afterDone') {
    advance(s, t, 'answer');
    return;
  }
  maybeChallenge(s, t);
}

/** Answers, complexity, edge cases, tracing, thinking aloud, small talk: mostly listening. */
function onTalk(s: State, t: Turn, info: UtteranceInfo, effective: UtteranceCategory, pending: PendingAsk | null): void {
  const stated = info.time !== null || info.space !== null;
  const asked = isComplexityAsk(pending) || pending === 'confirmComplexity';
  // A complexity they state settles a complexity question whenever they said it; a bare "answer"
  // only counts when it can be a reply.
  const wanted = isComplexityAsk(s.pending) || s.pending === 'confirmComplexity' || s.gate !== null;
  if (effective === 'complexity' || (stated && wanted) || (asked && effective === 'answer')) {
    onComplexityTalk(s, t, stated ? s.pending : pending);
    return;
  }
  const traced = has(info, 'tracing');
  switch (pending) {
    case 'checkIn':
      // Their reply to "where are you stuck?" earns the next rung of the ladder.
      if (effective === 'smallTalk') return;
      if (info.category === 'answer') t.out.tag = TAGS.stuck;
      giveHint(s, t);
      return;
    case 'failingInput':
      // They work out what the code returns; the interviewer lets them find the bug.
      if (!traced && (effective !== 'answer' || goingAlong(info.text))) return;
      setPending(s, null, t.at);
      if (!traced) recordVerify(s, t, `traced ${s.judge.failInput ?? 'an example'} when asked`, 'interviewer');
      return;
    case 'walkthrough':
      // An answer that is not a trace ("no, it's fine") closes the request without the credit.
      if (!traced && (effective !== 'answer' || goingAlong(info.text))) return;
      setPending(s, null, t.at);
      if (s.phase === 'afterDone') advance(s, t, 'answer');
      return;
    case 'otherCases':
      if (effective === 'thinking' || (goingAlong(info.text) && info.edgeIds.length === 0)) return;
      setPending(s, null, t.at);
      advance(s, t, 'answer');
      return;
    case 'optimize':
      // No new idea yet (a new idea arrives as an approach): leave them room to think.
      if (effective !== 'answer') return;
      setPending(s, null, t.at);
      say(s, t, 'ack', takeYourTimeLine());
      return;
    case 'approach':
      if (effective === 'answer') setPending(s, null, t.at);
      return;
    default:
  }
}
