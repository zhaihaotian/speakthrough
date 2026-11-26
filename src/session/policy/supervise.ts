// The 'turn' event (v0.3): layer 1 decides first (the fallback), then the brain's words, if any,
// pass the policy guards (mustReply, maySpeak, hint cap, covered items, repeats, cooldowns,
// mandatory moves, syntax, agreement, length). Accepted words replace the fallback's line, and the
// verdict's classification counts with them; a verdict without accepted words counts for nothing
// (wave 8, decision 1).

import { BRAIN_INTENTS, UTTERANCE_CATEGORIES } from '@/contracts';
import type {
  BrainIntent, BrainTurn, BrainVerdict, CandidateTurn, CodeFacts, InterviewerMove, PendingAsk, TurnBrief, UtteranceInfo,
} from '@/contracts';
import { guardReason, isSoftGuard, tidyClosing } from './brainGuards';
import { computeBrief, runLayer1 } from './brief';
import { recordModelEdges } from './checks';
import { asksAboutComplexity } from './parking';
import { questionSentence, sameLine } from './cues';
import { asksIfRight } from './goals';
import { grantableHint } from './hints';
import { noteTurn } from './cutOff';
import { heldAfterDrop, takeDroppedBack } from './resume';
import { echoesNet, withNetValues } from './netEcho';
import { AFTER_ACK_SEC, isComplexityAsk, owe, setPending } from './state';
import type { State } from './state';
import { valueOf } from './talk';
import type { Turn } from './turn';
import { grantHintFor, hintGranted, isReaction, lineSnapshot, markUnanswered, noteSilent, silentBefore, unsay } from './unanswered';
import type { TurnMemo } from './unanswered';
import { NO_ANSWER, NO_HINT_LEFT, SAID_NOTHING, aiNoteWhy, guardWhy, hintComingWhy } from './unansweredWhy';
import { isSolid } from './utterance';
import { hintMayBeGranted } from './hintGrant';
import { finalWords, sayAgainIfOwed } from './finalWords';
import { noteHeard } from './laterHint';
import { afterOptimizeWords } from './optimizeAsks';
import { finish, followUpAfterAnswer, followUpAnswered } from './wrap';
import { wantsAnswer } from './turnRules';

export { MAX_SENTENCES, MAX_WORDS, guardReason, testsAlreadyRan } from './brainGuards';

const INTENT_MOVE: Record<BrainIntent, InterviewerMove> = {
  ack: 'ack', answer: 'answer', answerCode: 'answerCode', confirm: 'react', probe: 'probe', correct: 'restate',
  hint: 'hint', goAhead: 'goAhead', askComplexity: 'askComplexity', askWalkthrough: 'askWalkthrough',
  askEdgeCases: 'askOtherCases', rephraseLast: 'rephraseLast', encourage: 'encourage',
  // Wave 12, P5: the goodbye; in the wrap-up it finishes the interview.
  close: 'ack',
};

export interface TurnEvent {
  turn: CandidateTurn;
  facts: CodeFacts;
  brain: BrainTurn | null;
  /** Wave 10: false = layer 1 may not word a reaction to the turn (hybrid). Absent = true. */
  rulesMaySpeak?: boolean;
  /** Wave 12: the session will not ask the model again for this turn (soft guards keep the words). */
  finalAttempt?: boolean;
}

/** How one turn event is decided (wave 12). */
interface DecideCtx {
  /** `rulesMaySpeak: false`. */
  hybrid: boolean;
  /** `finalAttempt: true`. */
  final: boolean;
  /** P3: the hint was granted for this attempt. */
  granted: boolean;
}

const OLD_WAY: DecideCtx = { hybrid: false, final: false, granted: false };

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

/** Technical checklist questions: never left open in the wrap-up (wave 12, P5). */
const TECHNICAL_ASKS: readonly PendingAsk[] = [
  'complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity', 'walkthrough', 'otherCases', 'approach', 'optimize',
];
/** Questions a go-ahead answers: the plan and its cost were agreed by the words that were said (P2). */
const GO_AHEAD_CLOSES: readonly PendingAsk[] = ['approach', 'complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity', 'optimize'];

/** The wrap-up step a line asks for, by its words (wave 12, P5). */
function wrapAsk(words: string): PendingAsk | null {
  if (/\bquestions? for me\b|\bany questions\b|\banything (?:you(?:'d| would) like|you want) to ask\b/i.test(words)) return 'questions';
  if (/\bhow (?:do|did) you (?:think|feel)\b|\bhow (?:it|that|the interview|today) went\b|\bhow did (?:it|that|today) go\b/i.test(words)) return 'selfAssess';
  return null;
}

function complexityAsk(s: State): PendingAsk {
  if (s.claims.time !== null) return 'spaceComplexity';
  return s.claims.space !== null ? 'timeComplexity' : 'complexity';
}

/** The question an accepted brain line leaves open. */
function pendingAfter(
  s: State, intent: BrainIntent | null, words: string,
  ctx: { pre: PendingAsk | null; answered: boolean; fallbackAsked: PendingAsk | null; hybrid?: boolean },
): PendingAsk | null {
  const carry = ctx.answered ? null : ctx.pre;
  if (intent === 'rephraseLast' || intent === 'encourage') return ctx.pre;
  if (ctx.hybrid) {
    // Wave 12, P2: the state follows the words that were said.
    if (s.phase === 'wrapUp') {
      const step = words.includes('?') ? wrapAsk(words) : null;
      if (step !== null) return step;
      const kept = ctx.fallbackAsked ?? carry;
      return kept !== null && TECHNICAL_ASKS.includes(kept) && s.v3.wrapComplexity === null ? null : kept;
    }
    const asked = questionSentence(words);
    if (asked !== null && asksAboutComplexity(asked) && (s.claims.time === null || s.claims.space === null)) return complexityAsk(s);
    if (asked !== null && /\b(?:edge|corner) cases?\b|\bother (?:cases|inputs)\b|\bwhat inputs?\b/i.test(asked) && s.checklist.edgeCases === undefined) {
      return 'otherCases';
    }
    if (intent === 'goAhead') {
      const open = ctx.fallbackAsked ?? carry;
      return open !== null && GO_AHEAD_CLOSES.includes(open) ? null : carry !== null && GO_AHEAD_CLOSES.includes(carry) ? null : carry;
    }
  }
  if (!words.includes('?')) return carry;
  if (intent === 'askComplexity') return complexityAsk(s);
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
  // Their words count as theirs for the later-hint guard from this turn on.
  noteHeard(s, ev.turn.text);
  const held = heldAfterDrop(s, ev.turn);
  s.v3.droppedReply = null;
  if (held !== null) {
    const { brief } = computeBrief(s, { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts });
    takeDroppedBack(s, t, held);
    return { brief, mustReply: held.joined, rejected: ev.brain ? 'dropped reply taken back' : null };
  }
  const hybrid = ev.rulesMaySpeak === false;
  const verdict = cleanVerdict(ev.brain);
  if (!hybrid) return oldWay(s, t, ev, verdict);
  const before = { phase: s.phase, pending: s.pending, line: s.v3.lastSpokenLine ?? s.lastSay };
  const result = hybridTurn(s, t, ev, verdict, memo);
  if (result !== null && verdict !== null && t.out.unanswered !== true) noteEdges(s, t, verdict, ev.turn.text, before);
  return result;
}

/** With `rulesMaySpeak` absent or true (no model engine): exactly as before wave 12. */
function oldWay(s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null): TurnResult | null {
  if (!verdict || verdict.act !== 'reply' || verdict.say === null) return decide(s, t, ev, null);
  // Wave 9, decision 1: the safety-net line word for word is no words of the brain's own. Only when
  // layer 1 may word the reply (`rulesMaySpeak` absent or true; until wave 11 that was Private mode;
  // wave 10, decision 2): with `rulesMaySpeak` false the model no longer sees that line, so equal words
  // are its own and the guards judge them like any other.
  const net = computeBrief(s, { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts });
  if (echoesNet(verdict.say, net.brief.fallback.say)) {
    const alone = decide(s, t, { ...ev, turn: withNetValues(ev.turn, verdict, net.read) }, null);
    return alone && { ...alone, rejected: 'the safety-net line' };
  }
  const trial = structuredClone(t);
  const tried = decide(structuredClone(s), trial, ev, verdict);
  if (tried !== null && tried.rejected === null && trial.out.words === 'brain' && trial.out.say !== null) {
    return decide(s, t, ev, verdict);
  }
  const alone = decide(s, t, ev, null);
  return alone && { ...alone, rejected: tried?.rejected ?? 'not used' };
}

/**
 * The model asks to give a hint (P3): its intent, or words the AI layer removed as the hidden notes,
 * on a turn that asks for help (second replay: a refusal for naming a technique first means the
 * words must not name it; it is no request for a hint, and "is it correct?" is none either).
 */
function wantsHint(s: State, v: BrainVerdict, turn: CandidateTurn): boolean {
  const wanted = v.intent === 'hint' || (v.say === null && /^reads the notes/i.test(v.guardNote?.trim() ?? ''));
  return wanted && hintMayBeGranted(s, v, turn);
}

/**
 * Wave 12 (hybrid): the model's reply is spoken unless a hard guard refuses it, and its reading of
 * the turn moves the interview.
 * - P1: when the decision with the model's classification sends the code to the judge, that stands.
 * - P3: a hint the model wants where none is allowed: unanswered once, the next attempt's brief
 *   allows the next rung (on the final attempt it is allowed at once).
 * - P2: a soft guard refuses once (unanswered, so the session asks again); on the final attempt the
 *   words are used. A hard guard: as wave 10 (unanswered when layer 1 alone would react).
 */
function hybridTurn(s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null, memo: TurnMemo): TurnResult | null {
  const ctx: DecideCtx = { hybrid: true, final: ev.finalAttempt === true, granted: hintGranted(memo, ev.turn) };
  if (verdict !== null) {
    let trial = structuredClone(t);
    let tried = decide(structuredClone(s), trial, ev, verdict, ctx);
    if (tried?.rejected === 'judge') {
      const judged = decide(s, t, ev, verdict, ctx);
      return judged && { ...judged, rejected: null };
    }
    if (tried !== null && !ctx.granted && wantsHint(s, verdict, ev.turn) && tried.brief.hint === null && hintPhase(s)) {
      const rung = grantableHint(s);
      if (!ctx.final) {
        grantHintFor(memo, ev.turn);
        markUnanswered(t, rung === null ? NO_HINT_LEFT : hintComingWhy(rung.level));
        return { brief: tried.brief, mustReply: tried.mustReply, rejected: 'hint: granted for the next attempt' };
      }
      // The last attempt: the hint is allowed now, and the words (if any) give it.
      ctx.granted = true;
      trial = structuredClone(t);
      tried = decide(structuredClone(s), trial, ev, verdict, ctx);
    }
    if (verdict.act === 'reply' && verdict.say !== null) {
      if (tried !== null && tried.rejected === null && trial.out.words === 'brain' && trial.out.say !== null) {
        return decide(s, t, ev, verdict, ctx);
      }
      const reason = tried?.rejected ?? 'not used';
      if (isSoftGuard(reason) && !ctx.final && tried !== null) {
        // P2: refused once with the reason, so the session asks again, whatever layer 1 alone would do.
        markUnanswered(t, guardWhy(reason));
        return { brief: tried.brief, mustReply: tried.mustReply, rejected: `${reason}: asked again` };
      }
      const alone = withoutWords(s, t, ev, null, memo, guardWhy(reason), ctx);
      return alone && { ...alone, rejected: reason };
    }
  }
  // Wave 10b: why, in words the model can act on next attempt.
  const why = verdict === null ? NO_ANSWER : verdict.act === 'silent' ? SAID_NOTHING : aiNoteWhy(verdict.guardNote);
  return withoutWords(s, t, ev, verdict, memo, why, ctx);
}

/** Phases where a hint can be granted (P3). */
function hintPhase(s: State): boolean {
  return s.phase === 'discussing' || s.phase === 'coding' || s.phase === 'afterDone' || s.phase === 'followUp';
}

/** P7: the model's edge-case reading records the checklist item. */
function noteEdges(
  s: State, t: Turn, v: BrainVerdict, text: string, before: { phase: string; pending: PendingAsk | null; line: string | null },
): void {
  const labelled = v.kind === 'edgeCase' || (Array.isArray(v.also) && v.also.includes('edgeCase'));
  const ids = Array.isArray(v.edgeIds) ? v.edgeIds : [];
  if (!labelled && ids.length === 0) return;
  if (before.phase === 'followUp' || before.phase === 'ended' || s.ended) return;
  const askedCases = before.pending === 'otherCases'
    || (before.line !== null && /\?/.test(before.line) && /\b(?:edge|corner|other) cases?\b|\binputs?\b|\bempty\b|\bsingle\b/i.test(before.line));
  const how = askedCases ? 'whenAsked' : before.phase === 'discussing' ? 'raised' : 'coding';
  recordModelEdges(s, t, ids, text, how);
}

/**
 * Wave 12, P4: accepted words on a follow-up that end in a question keep the talk open: no timer to
 * the next step and no bank line until that question is answered (words that do not ask again) or
 * FOLLOW_UP_HOLD_SEC pass with no turn (tick.ts).
 */
function keepFollowUpTalk(s: State, t: Turn, words: string): void {
  const closed = s.followUps.current === null && !s.followUps.awaitingAsk;
  if (!closed) return;
  if (/\?\s*$/.test(words)) {
    s.followUps.nextAt = null;
    s.v3.followUpQ = t.at;
  } else if (s.v3.followUpQ != null) {
    s.v3.followUpQ = null;
    s.followUps.nextAt = t.at + AFTER_ACK_SEC;
  }
}

/**
 * Wave 10, decision 2 (hybrid, no usable model words): layer 1 decides alone when that is silence
 * or not a reaction (`isReaction`). Otherwise the turn is `unanswered` (the engine puts the state
 * back as it was before the event), except a second silent verdict on the same turn when no reply
 * is owed: then the silence stands, with layer 1's reading of the turn but no line.
 */
function withoutWords(
  s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null, memo: TurnMemo, why: string, ctx: DecideCtx,
): TurnResult | null {
  // Layer 1 alone, with a granted hint (P3) still granted: its rung is the decision.
  const alone: DecideCtx = { ...ctx };
  const trial = structuredClone(t);
  const tried = decide(structuredClone(s), trial, ev, null, alone);
  if (tried === null || !isReaction(trial.out, tried.brief)) return decide(s, t, ev, null, alone);
  const silent = verdict?.act === 'silent';
  const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
  // A turn spoken to the interviewer, or one that answers the interviewer's own open question by
  // layer 1's reading (wave 10c, lead decision), is always owed its reply, whatever the verdict's labels.
  const owed = (): boolean => tried.brief.addressed || tried.brief.answersPending || tried.brief.mustReply
    || (verdict !== null && computeBrief(s, request, infoFrom(verdict, ev.turn), verdict, brainAnswers).brief.mustReply);
  if (silent && silentBefore(memo, ev.turn) && !owed()) {
    const before = lineSnapshot(s);
    const decided = decide(s, t, ev, null, alone);
    unsay(s, t, before, decided?.brief.answersPending === true);
    return decided && { ...decided, mustReply: false, rejected: 'silent twice: the silence stands' };
  }
  // Fifth replay of wave 12 (the owner: silence is the worse failure): the final attempt of a turn
  // owed a reply, with no model words left to say (refused by a guard, removed by the AI layer,
  // silent, or no answer at all), says layer 1's own line for the turn; it is held over only when
  // layer 1 has no words either. Never the refused words: a hard guard still keeps them from the
  // candidate, and the turn ends with what layer 1 would have said without a model.
  if (ctx.final && hasWords(trial.out) && owed()) {
    const decided = decide(s, t, ev, null, alone);
    return decided && { ...decided, rejected: `${why}: layer 1's line on the final attempt` };
  }
  if (silent) noteSilent(memo, ev.turn);
  markUnanswered(t, why);
  return { brief: tried.brief, mustReply: tried.mustReply, rejected: silent ? 'silent: unanswered' : 'no usable words: unanswered' };
}

/** Layer 1's decision says something: its own line, or the answer the session's clarifier gives. */
function hasWords(out: Turn['out']): boolean {
  return (out.say !== null && out.say.trim() !== '') || out.effects.includes('answerQuestion');
}

function decide(s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null, ctx: DecideCtx = OLD_WAY): TurnResult | null {
  const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
  const info = verdict ? infoFrom(verdict, ev.turn) : ev.turn.info;
  const { brief, read, invitedOnly } = computeBrief(s, request, info, verdict, brainAnswers, { granted: ctx.granted });
  if (!read || read.filler) return null;
  // One rule: the brief recomputed for this event, with the brain's classification, says whether a reply is owed.
  const mustReply = brief.mustReply;
  const snap = askingSnapshot(s);
  const recent = repeatSet(s, brief);
  // The engine never says the line said last again (decision 6): on the final attempt too, such words are refused.
  const lastSaid = [s.lastSay, s.v3.lastSpokenLine].filter((l): l is string => l !== null);
  const pre = s.pending;
  // Wave 10, decision 5: the open follow-up is answered by the model's reading only when it says so
  // and the turn has content (never a hold, a hint request, a question or "I'm stuck").
  const onFollowUp = pre === 'followUp' && s.phase === 'followUp';
  // Wave 12, P4: "am I right?" on the follow-up is judged by the model's words, which close it.
  const checksRight = ctx.hybrid && onFollowUp && verdict !== null && asksIfRight(ev.turn.text);
  const answered = checksRight || (brief.answersPending && (!onFollowUp || read.brainCloses !== false));
  const phaseBefore = s.phase;
  const preSeq = s.v3.pendingSeq;
  const value = valueOf(ev.turn.text, verdict?.answerValue);
  s.handlingHeard = t.heard;
  try {
    runLayer1(s, t, ev.turn, read, ev.facts, value, ctx.granted);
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
  // Lead, wave 12 device check: a goodbye before the wrap-up is cut from otherwise good words.
  // Words that repeat a recent line are left as they are, for the repeat guards to judge.
  const repeated = verdict.say !== null && [...recent, ...lastSaid].some((line) => sameLine(line, verdict.say as string));
  const cloud = ctx.hybrid && ev.brain?.engine === 'cloud';
  const tidied = cloud && !repeated
    ? tidyClosing(s, verdict, brief.mandatory ? brief.fallback.say : null, phaseBefore, brief.mustReply ? brief.fallback.say : null) : verdict;
  // Replay fixes, the final attempt (no hard refusal into silence): see finalWords.ts.
  const said = cloud && ctx.final ? finalWords(s, brief, tidied, ev.turn.text, lastSaid) : tidied;
  const offered = said.say;
  if (offered === null) return { brief, mustReply, rejected: 'no words' };

  // Wave 8c: only the cloud is invited to answer a possible question; the device brain's words are
  // judged as before (wave 8c), so a device turn decides exactly as it did.
  const guarded = invitedOnly === true && ev.brain?.engine !== 'cloud' ? { ...brief, maySpeak: false } : brief;
  // Wave 12, P2: the classes of guard apply to a cloud verdict in hybrid.
  const rejected = guardReason(s, guarded, said, offered, {
    facts: ev.facts, text: ev.turn.text, encourageBefore: snap.lastEncourageAt, recent, unfinished: read.unfinished,
  }, { hybrid: ctx.hybrid && ev.brain?.engine === 'cloud', final: ctx.final });
  if (rejected) return { brief, mustReply, rejected };
  let words = ctx.final ? sayAgainIfOwed(offered, lastSaid, brief.mustReply, ev.turn.text) : offered;
  if (words === null) return { brief, mustReply, rejected: 'repeats a recent line' };

  const intent = said.intent;
  const fallbackAsked = s.v3.pendingSeq !== preSeq ? s.pending : null;
  if (brief.mandatory) {
    t.out.say = words;
    // Wave 12, P2/P5: a wrap-up step whose words do not ask it was not asked.
    const step = s.pending;
    if (ctx.hybrid && s.phase === 'wrapUp' && (step === 'selfAssess' || step === 'questions') && s.v3.pendingSeq !== preSeq && !words.includes('?')) {
      setPending(s, null, t.at);
      s.v3.wrapAsked = (s.v3.wrapAsked ?? []).filter((x) => x !== step);
    }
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
    const next = layer1Closed ? null : pendingAfter(s, intent, words, { pre, answered, fallbackAsked, hybrid: ctx.hybrid });
    if (next !== null && (next === 'complexity' || next === 'timeComplexity' || next === 'spaceComplexity')) {
      if (s.claims.time === null) owe(s, 'time', t.at);
      if (s.claims.space === null) owe(s, 'space', t.at);
      if (s.phase === 'discussing') s.complexityAskedBeforeCoding = true;
    }
    if (next !== null && words.includes('?')) setPending(s, next, t.at);
    else if (next !== s.pending) setPending(s, next, t.at);
    afterOptimizeWords(s, words, ev.turn.text, t.at);
    // Wave 9, decision 4: accepted words that answer the open follow-up close it.
    if (onFollowUp && answered && s.phase === 'followUp' && s.followUps.current !== null) followUpAnswered(s, t);
    if (ctx.hybrid && phaseBefore === 'followUp' && s.phase === 'followUp') keepFollowUpTalk(s, t, words);
    // Fifth replay addendum: the answer to what they asked first, then the follow-up that was waiting.
    if (wantsAnswer(read.effective, ev.turn.text)) words = followUpAfterAnswer(s, t, words) ?? words;
  }
  // Wave 12, P5: the model's goodbye in the wrap-up ends the interview; its words are the last line.
  // Second replay: not on the turn that layer 1 itself took into the wrap-up ("are we done?").
  if (ctx.hybrid && intent === 'close' && s.phase === 'wrapUp' && phaseBefore === 'wrapUp') {
    finish(s, t, false);
    t.out.move = 'ack';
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
