// The 'turn' event (v0.3): layer 1 decides first (the fallback), then the brain's words, if any,
// pass the policy guards (mustReply, maySpeak, hint cap, covered items, repeats, cooldowns,
// mandatory moves, syntax, agreement, length). Accepted words replace the fallback's line, and the
// verdict's classification counts with them; a verdict without accepted words counts for nothing
// (wave 8, decision 1).

import { BRAIN_INTENTS, UTTERANCE_CATEGORIES } from '@/contracts';
import type {
  BrainIntent, BrainTurn, BrainVerdict, CandidateTurn, CodeFacts, InterviewerMove, PendingAsk, TurnBrief, UtteranceInfo,
} from '@/contracts';
import { guardReason } from './brainGuards';
import { computeBrief, runLayer1 } from './brief';
import { noteTurn } from './cutOff';
import { heldAfterDrop, takeDroppedBack } from './resume';
import { echoesNet, withNetValues } from './netEcho';
import { isComplexityAsk, owe, setPending } from './state';
import type { State } from './state';
import { valueOf } from './talk';
import type { Turn } from './turn';
import { isReaction, lineSnapshot, markUnanswered, noteSilent, silentBefore, unsay } from './unanswered';
import type { TurnMemo } from './unanswered';
import { NO_ANSWER, SAID_NOTHING, aiNoteWhy, guardWhy } from './unansweredWhy';
import { isSolid } from './utterance';
import { followUpAnswered } from './wrap';

export { MAX_SENTENCES, MAX_WORDS, guardReason, testsAlreadyRan } from './brainGuards';

const INTENT_MOVE: Record<BrainIntent, InterviewerMove> = {
  ack: 'ack', answer: 'answer', answerCode: 'answerCode', confirm: 'react', probe: 'probe', correct: 'restate',
  hint: 'hint', goAhead: 'goAhead', askComplexity: 'askComplexity', askWalkthrough: 'askWalkthrough',
  askEdgeCases: 'askOtherCases', rephraseLast: 'rephraseLast', encourage: 'encourage',
};

export interface TurnEvent {
  turn: CandidateTurn;
  facts: CodeFacts;
  brain: BrainTurn | null;
  /** Wave 10: false = layer 1 may not word a reaction to the turn (hybrid). Absent = true. */
  rulesMaySpeak?: boolean;
}

/** The brain's output crossed a module boundary: keep it only in the shape the contract promises. */
function cleanVerdict(brain: BrainTurn | null | undefined): BrainVerdict | null {
  const v = brain?.verdict;
  if (!v || typeof v !== 'object') return null;
  if (!UTTERANCE_CATEGORIES.includes(v.kind)) return null;
  const intent = v.intent !== null && BRAIN_INTENTS.includes(v.intent) ? v.intent : null;
  return { ...v, intent, say: typeof v.say === 'string' && v.say.trim() !== '' ? v.say.trim() : null };
}

function infoFrom(v: BrainVerdict, turn: CandidateTurn): UtteranceInfo {
  return {
    text: turn.text, category: v.kind, also: Array.isArray(v.also) ? v.also : [], approach: v.approach ?? null,
    time: v.time ?? null, space: v.space ?? null, edgeIds: Array.isArray(v.edgeIds) ? v.edgeIds : [],
  };
}

/**
 * The lines the brain's words may not repeat (wave 8b, B1), taken before layer 1 decides the turn:
 * the last three decided lines, the last line said (also one the session wrote as an answer or the
 * resume path said again), the last one played, and the brief's last line. The engine's own repeat
 * rule (`saysAgain`) looks at the last two, so words it would rewrite are refused here instead, and
 * the turn is layer 1's alone (decision 1).
 */
function repeatSet(s: State, brief: TurnBrief): string[] {
  return [...s.v3.recent.slice(-3), s.lastSay, s.v3.lastSpokenLine, brief.lastLine].filter((l): l is string => l !== null);
}

/**
 * Whether the brain's verdict lets a turn answer the pending question. The brain may say that a turn
 * layer 1 took for an answer by its timing is not one yet (an explanation cut off mid-sentence), but
 * not when its own classification carries what the question asked for: a complexity for a complexity
 * question, a value for the failing-input question.
 */
export function brainAnswers(v: BrainVerdict, pending: PendingAsk | null): boolean {
  if (v.answersPending) return true;
  if (isComplexityAsk(pending) || pending === 'confirmComplexity') return v.time !== null || v.space !== null;
  if (pending === 'failingInput') return v.answerValue !== null;
  return false;
}

/** What the fallback's line set in motion, put back when that line is not said after all. */
function askingSnapshot(s: State) {
  return {
    complexityAskedBeforeCoding: s.complexityAskedBeforeCoding, ideaWalkAsked: s.ideaWalkAsked,
    challenged: [...s.challenged], pushedFor: [...s.pushedFor], pushesBeforeCoding: s.pushesBeforeCoding,
    goAheadFor: [...s.goAheadFor], hintLevel: s.hintLevel, hintsUsed: s.checklist.hintsUsed,
    hintsExhaustedSaid: s.hintsExhaustedSaid, stuck: { ...s.stuck }, lastEncourageAt: s.v3.lastEncourageAt,
    approachAsked: s.approachAsked, approachAskedAt: s.approachAskedAt, complexityParked: s.v3.complexityParked,
  };
}

function restoreAsking(s: State, snap: ReturnType<typeof askingSnapshot>): void {
  s.complexityAskedBeforeCoding = snap.complexityAskedBeforeCoding;
  s.ideaWalkAsked = snap.ideaWalkAsked;
  s.challenged = snap.challenged;
  s.pushedFor = snap.pushedFor;
  s.pushesBeforeCoding = snap.pushesBeforeCoding;
  s.goAheadFor = snap.goAheadFor;
  s.hintLevel = snap.hintLevel;
  s.checklist.hintsUsed = snap.hintsUsed;
  s.hintsExhaustedSaid = snap.hintsExhaustedSaid;
  s.stuck = snap.stuck;
  s.v3.lastEncourageAt = snap.lastEncourageAt;
  s.approachAsked = snap.approachAsked;
  s.approachAskedAt = snap.approachAskedAt;
  s.v3.complexityParked = snap.complexityParked;
}

/** The question an accepted brain line leaves open. */
function pendingAfter(
  s: State, intent: BrainIntent | null, words: string, ctx: { pre: PendingAsk | null; answered: boolean; fallbackAsked: PendingAsk | null },
): PendingAsk | null {
  const carry = ctx.answered ? null : ctx.pre;
  if (intent === 'rephraseLast' || intent === 'encourage') return ctx.pre;
  if (!words.includes('?')) return carry;
  if (intent === 'askComplexity') {
    if (s.claims.time !== null) return 'spaceComplexity';
    return s.claims.space !== null ? 'timeComplexity' : 'complexity';
  }
  if (intent === 'askWalkthrough') return 'walkthrough';
  if (intent === 'askEdgeCases') return 'otherCases';
  if ((intent === 'probe' || intent === 'answerCode') && s.v3.lastJudge?.summary.shortestFail && (ctx.pre === 'failingInput' || ctx.fallbackAsked === 'failingInput')) {
    return 'failingInput';
  }
  if (ctx.fallbackAsked) return ctx.fallbackAsked;
  const agreed = s.checklist.approach !== undefined || isSolid(s.approach);
  if (intent === 'confirm' && agreed && (s.claims.time === null || s.claims.space === null)) return 'complexity';
  if (intent === 'confirm' && !agreed && (s.phase === 'discussing' || s.phase === 'coding')) return 'approach';
  return carry;
}

export interface TurnResult {
  brief: TurnBrief;
  mustReply: boolean;
  /** Why the brain's words were not used (debug), or null. */
  rejected: string | null;
}

/**
 * Lead decision 1 (wave 8): a verdict that does not give usable words gives nothing. A silent
 * verdict, or words a guard refuses, leaves the turn exactly as layer 1 decides it alone (its own
 * reading, line or silence, state changes): the verdict's kind, approach, complexity and
 * `answersPending` are not used. Accepted words are used with their classification. So a turn with
 * a brain is never quieter than layer 1 alone, and one wrong label on a silent verdict cannot move the interview.
 * The guards judge the words against the state the turn leaves, so they are tried on a copy first.
 */
export function onTurnEvent(s: State, t: Turn, ev: TurnEvent, memo: TurnMemo = { silent: [] }): TurnResult | null {
  // Decision 3: the dropped reply's turn plus a hold is that turn alone; its reply is said now.
  // A hold alone keeps the floor quiet, with the question open again (review M1).
  const held = heldAfterDrop(s, ev.turn);
  s.v3.droppedReply = null;
  if (held !== null) {
    const { brief } = computeBrief(s, { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts });
    takeDroppedBack(s, t, held);
    return { brief, mustReply: held.joined, rejected: ev.brain ? 'dropped reply taken back' : null };
  }
  const hybrid = ev.rulesMaySpeak === false;
  const verdict = cleanVerdict(ev.brain);
  if (!verdict || verdict.act !== 'reply' || verdict.say === null) {
    // Wave 10b: why, in words the model can act on next attempt.
    const why = verdict === null ? NO_ANSWER : verdict.act === 'silent' ? SAID_NOTHING : aiNoteWhy(verdict.guardNote);
    return hybrid ? withoutWords(s, t, ev, verdict, memo, why) : decide(s, t, ev, null);
  }
  // Wave 9, decision 1: the safety-net line word for word is no words of the brain's own. Only when
  // layer 1 may word the reply (`rulesMaySpeak` absent or true; until wave 11 that was Private mode;
  // wave 10, decision 2): with `rulesMaySpeak` false the model no longer sees that line, so equal words
  // are its own and the guards judge them like any other.
  if (!hybrid) {
    const net = computeBrief(s, { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts });
    if (echoesNet(verdict.say, net.brief.fallback.say)) {
      const alone = decide(s, t, { ...ev, turn: withNetValues(ev.turn, verdict, net.read) }, null);
      return alone && { ...alone, rejected: 'the safety-net line' };
    }
  }
  const trial = structuredClone(t);
  const tried = decide(structuredClone(s), trial, ev, verdict);
  if (tried !== null && tried.rejected === null && trial.out.words === 'brain' && trial.out.say !== null) {
    return decide(s, t, ev, verdict);
  }
  const alone = hybrid ? withoutWords(s, t, ev, null, memo, guardWhy(tried?.rejected ?? 'not used')) : decide(s, t, ev, null);
  return alone && { ...alone, rejected: tried?.rejected ?? 'not used' };
}

/**
 * Wave 10, decision 2 (hybrid, no usable model words): layer 1 decides alone when that is silence
 * or not a reaction (`isReaction`). Otherwise the turn is `unanswered` (the engine puts the state
 * back as it was before the event), except a second silent verdict on the same turn when no reply
 * is owed: then the silence stands, with layer 1's reading of the turn but no line.
 */
function withoutWords(
  s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null, memo: TurnMemo, why: string,
): TurnResult | null {
  const trial = structuredClone(t);
  const tried = decide(structuredClone(s), trial, ev, null);
  if (tried === null || !isReaction(trial.out, tried.brief)) return decide(s, t, ev, null);
  const silent = verdict?.act === 'silent';
  if (silent && silentBefore(memo, ev.turn)) {
    const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
    // A turn spoken to the interviewer, or one that answers the interviewer's own open question by
    // layer 1's reading (wave 10c, lead decision), is always owed its reply, whatever the verdict's labels.
    const owed = tried.brief.addressed || tried.brief.answersPending || computeBrief(s, request, infoFrom(verdict, ev.turn), verdict, brainAnswers).brief.mustReply;
    if (!owed) {
      const before = lineSnapshot(s);
      const alone = decide(s, t, ev, null);
      unsay(s, t, before, alone?.brief.answersPending === true);
      return alone && { ...alone, mustReply: false, rejected: 'silent twice: the silence stands' };
    }
  }
  if (silent) noteSilent(memo, ev.turn);
  markUnanswered(t, why);
  return { brief: tried.brief, mustReply: tried.mustReply, rejected: silent ? 'silent: unanswered' : 'no usable words: unanswered' };
}

function decide(s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null): TurnResult | null {
  const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
  const info = verdict ? infoFrom(verdict, ev.turn) : ev.turn.info;
  const { brief, read, invitedOnly } = computeBrief(s, request, info, verdict, brainAnswers);
  if (!read || read.filler) return null;
  // One rule: the brief recomputed for this event, with the brain's classification, says whether a reply is owed.
  const mustReply = brief.mustReply;
  const snap = askingSnapshot(s);
  const recent = repeatSet(s, brief);
  const pre = s.pending;
  // Wave 10, decision 5: the open follow-up is answered by the model's reading only when it says so
  // and the turn has content (never a hold, a hint request, a question or "I'm stuck").
  const onFollowUp = pre === 'followUp' && s.phase === 'followUp';
  const answered = brief.answersPending && (!onFollowUp || read.brainCloses !== false);
  const preSeq = s.v3.pendingSeq;
  const value = valueOf(ev.turn.text, verdict?.answerValue);
  s.handlingHeard = t.heard;
  try {
    runLayer1(s, t, ev.turn, read, ev.facts, value);
  } finally {
    s.handlingHeard = null;
  }
  noteTurn(s, read, ev.turn, info, ev.facts, value, t.at, t.heard);
  // The brain's question had its answer (a half sentence still may finish it).
  if (!read.unfinished) s.v3.brainAsked = null;
  if (!verdict) return { brief, mustReply, rejected: null };
  const fallback = { ...t.out, effects: [...t.out.effects] };
  const fixedEffect = fallback.effects.includes('judge');
  if (fixedEffect) return { brief, mustReply, rejected: 'judge' };
  const words = verdict.say;
  if (words === null) return { brief, mustReply, rejected: 'no words' };

  // Wave 8c: only the cloud is invited to answer a possible question; the device brain's words are
  // judged as before (wave 8c), so a device turn decides exactly as it did.
  const guarded = invitedOnly === true && ev.brain?.engine !== 'cloud' ? { ...brief, maySpeak: false } : brief;
  const rejected = guardReason(s, guarded, verdict, words, {
    facts: ev.facts, text: ev.turn.text, encourageBefore: snap.lastEncourageAt, recent, unfinished: read.unfinished,
  });
  if (rejected) return { brief, mustReply, rejected };

  const intent = verdict.intent;
  const fallbackAsked = s.v3.pendingSeq !== preSeq ? s.pending : null;
  if (brief.mandatory) {
    t.out.say = words;
  } else {
    const move = INTENT_MOVE[intent ?? 'ack'];
    if (move !== fallback.move) restoreAsking(s, snap);
    t.out.move = move;
    t.out.say = words;
    t.out.replayRate = null;
    t.out.hintLevel = null;
    t.out.askChip = false;
    t.out.effects = fallback.effects.filter((e) => e !== 'answerQuestion');
    // brief.hint is non-null only when the fallback itself is that hint: layer 1 already counted it.
    // The fallback's own level: a ladder rung, or null for the follow-up hint (not a ladder rung, wave 10b).
    if (intent === 'hint' && brief.hint) t.out.hintLevel = fallback.hintLevel;
    if (intent === 'encourage') s.v3.lastEncourageAt = t.at;
    s.lastSay = words;
    // Wave 10c: layer 1 left or closed the open follow-up (its decision, in the brief's goal): the
    // model's words only word that, and the follow-up stays left exactly as layer 1 left it.
    const layer1Closed = onFollowUp && s.phase === 'followUp' && s.followUps.current === null;
    const next = layer1Closed ? null : pendingAfter(s, intent, words, { pre, answered, fallbackAsked });
    if (next !== null && (next === 'complexity' || next === 'timeComplexity' || next === 'spaceComplexity')) {
      if (s.claims.time === null) owe(s, 'time', t.at);
      if (s.claims.space === null) owe(s, 'space', t.at);
      if (s.phase === 'discussing') s.complexityAskedBeforeCoding = true;
    }
    if (next !== null && words.includes('?')) setPending(s, next, t.at);
    else if (next !== s.pending) setPending(s, next, t.at);
    // Wave 9, decision 4: accepted words that answer the open follow-up close it.
    if (onFollowUp && answered && s.phase === 'followUp' && s.followUps.current !== null) followUpAnswered(s, t);
  }
  s.lastSay = words;
  s.lastMove = t.out.move;
  s.lastLineAt = t.at;
  if (s.v3.pendingSeq !== preSeq && s.pending !== null) s.v3.pendingLine = words;
  if (intent === 'answer') s.v3.told = [...s.v3.told, words].slice(-8);
  t.out.words = 'brain';
  t.out.intent = intent;
  return { brief, mustReply, rejected: null };
}
