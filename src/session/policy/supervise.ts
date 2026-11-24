// The 'turn' event (v0.3): layer 1 decides first (the fallback), then the brain's words, if any,
// pass the policy guards (mustReply, maySpeak, hint cap, covered items, repeats, cooldowns,
// mandatory moves, syntax, agreement, length). Accepted words replace the fallback's line; the
// checklist ticks from the classification stay either way.

import { BRAIN_INTENTS, UTTERANCE_CATEGORIES } from '@/contracts';
import type {
  BrainIntent, BrainTurn, BrainVerdict, BriefRequest, CandidateTurn, CodeFacts, InterviewerMove, PendingAsk, TurnBrief,
  UtteranceCategory, UtteranceInfo,
} from '@/contracts';
import { agrees, dangling, normalise, questionSentence, roleConfusion, sameQuestion, sentenceCount, statesFix, wordCount } from './cues';
import { GO_ON_SHORT, syntaxHead } from './talkLines';
import { computeBrief, runLayer1 } from './brief';
import { noteTurn } from './cutOff';
import { asksAboutComplexity, complexityBlocked } from './parking';
import { sameValue } from './numbers';
import { isComplexityAsk, owe, setPending } from './state';
import type { State } from './state';
import { ENCOURAGE_COOLDOWN_SEC, valueOf } from './talk';
import type { Turn } from './turn';
import { isSolid } from './utterance';

export const MAX_SENTENCES = 2;
export const MAX_WORDS = 35;

const INTENT_MOVE: Record<BrainIntent, InterviewerMove> = {
  ack: 'ack', answer: 'answer', answerCode: 'answerCode', confirm: 'react', probe: 'probe', correct: 'restate',
  hint: 'hint', goAhead: 'goAhead', askComplexity: 'askComplexity', askWalkthrough: 'askWalkthrough',
  askEdgeCases: 'askOtherCases', rephraseLast: 'rephraseLast', encourage: 'encourage',
};

export interface TurnEvent {
  turn: CandidateTurn;
  facts: CodeFacts;
  brain: BrainTurn | null;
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

/** Numbers, quoted code and line references of a mandatory line: the brain's wording must keep them all. */
function anchors(line: string): string[] {
  const out = new Set<string>();
  for (const m of line.matchAll(/`[^`]+`/g)) out.add(m[0].slice(1, -1).toLowerCase());
  for (const m of line.matchAll(/-?\d+(?:[.,]\d+)*/g)) out.add(m[0]);
  return [...out];
}

/**
 * "Sounds good, go ahead" while the complexity was asked for and no time was stated (lead decision
 * 4): agreement with something nobody said. Also while coding (a fix after a failed run).
 */
function praisesUnstatedComplexity(s: State, v: BrainVerdict, words: string): boolean {
  if ((s.phase !== 'discussing' && s.phase !== 'coding') || s.claims.time !== null) return false;
  const asked = s.complexityAskedBeforeCoding || s.v3.complexityAsks > 0 || s.v3.complexityAsksAfter > 0
    || isComplexityAsk(s.pending) || s.gate !== null;
  if (!asked) return false;
  // "Go ahead and walk me through it" invites more talk; only a go-ahead to code is agreement.
  const goAhead = v.intent === 'goAhead' || /\bgo ahead\b(?! and (?:walk|explain|tell|describe|trace|think|finish|continue|run|test|try|check))/i.test(words);
  return goAhead && /\b(good|great|sounds|makes sense|works|right|yes|sure|fine|perfect)\b/i.test(words);
}

/** "How would you change it?", "Where would you change it?", "So what would you do to fix it?" (review m2). */
function asksForChange(words: string): boolean {
  const asked = questionSentence(words);
  return asked !== null && /\b(?:change|fix)\b/i.test(asked) && /\b(?:what|how|where|which)\b/i.test(asked)
    && /\b(?:you|your)\b/i.test(asked);
}

const RUN_IT_WORDS = /\bgo ahead(?:,)? (?:and )?(?:run|test)\b|\brun (?:it|the tests|your code)\b/i;

/** The tests are running now, or their last run was on the code as it is (N10). */
export function testsAlreadyRan(s: State, facts: CodeFacts): boolean {
  if (s.judge.waitingSince !== null) return true;
  const last = s.v3.lastJudge?.summary;
  return !!last && !facts.changedSinceJudge && last.error === null;
}

/**
 * A question about the last run's crash after the code was edited (lead decision 6, wave 5): the
 * crash may be named as the last run's, and a new run offered, but not quizzed.
 */
function quizzesStaleCrash(s: State, facts: CodeFacts, words: string): boolean {
  const crash = s.v3.lastJudge?.summary.shortestFail?.crash;
  if (!crash || !facts.changedSinceJudge) return false;
  const asked = questionSentence(words);
  if (asked === null || /\b(?:re-?)?run (?:it|them|the tests|your code)\b/i.test(asked)) return false;
  const aboutLine = crash.line !== null && new RegExp(`\\bline ${crash.line}\\b`, 'i').test(asked);
  return aboutLine || asked.includes(crash.type) || /\b(?:that|the last) run\b/i.test(asked);
}

/** Why the brain's words cannot be used, or null when they can. Exported for the guard tests. */
export function guardReason(
  s: State, brief: TurnBrief, v: BrainVerdict, words: string,
  ctx: { facts: CodeFacts; text: string; encourageBefore: number | null; recent: string[]; unfinished?: boolean },
): string | null {
  if (!brief.maySpeak && !brief.addressed) return 'may not speak';
  // Cut off mid-sentence (ACC-M1): no reaction to half a thought and no next question. Layer 1's
  // reading decides, so a finished answer that only looks cut off is not refused (review M1).
  const unfinished = ctx.unfinished ?? (!brief.addressed && dangling(ctx.text));
  if (unfinished && !(GO_ON_SHORT as readonly string[]).includes(words)) return 'turn cut off mid-sentence';
  // The tests are running, or already ran on this very code: sending them to run it is wrong (N10, review m6).
  if (RUN_IT_WORDS.test(words) && testsAlreadyRan(s, ctx.facts)) return 'tests already ran';
  if (quizzesStaleCrash(s, ctx.facts, words)) return 'quizzes a crash the edit removed';
  if (/\bwrong\b/i.test(words)) return 'says wrong';
  // They just said what they will change (wave 7, item 4): asking it again ignores the answer.
  if (brief.pending?.ask === 'failingInput' && statesFix(ctx.text) && asksForChange(words)) return 'asks for the fix they stated';
  if (roleConfusion(words)) return 'role confusion';
  const syntax = ctx.facts.syntax;
  const aboutCode = v.kind === 'codeQuestion' || v.intent === 'answerCode';
  if (syntax?.ok === false && aboutCode) {
    const lower = words.toLowerCase();
    const needLine = syntax.line === null || lower.includes(`line ${syntax.line}`);
    // The message's first sentence, as the bank line says it.
    if (!needLine || !lower.includes(syntaxHead(syntax.message ?? '').toLowerCase())) return 'syntax error not named';
  }
  if (brief.failing && agrees(words)) {
    const value = valueOf(ctx.text, v.answerValue);
    if (brief.failing.crashed || value === null || !sameValue(value, brief.failing.expected)) return 'agrees with a value that differs';
  }
  if (v.intent === 'hint' && brief.hint === null) return 'hint not allowed';
  if (v.intent === 'askComplexity' && s.claims.time !== null && s.claims.space !== null) return 'complexity covered';
  // Rephrasing the open complexity question asks it again too.
  const rephrases = v.intent === 'rephraseLast' && isComplexityAsk(s.pending);
  if (complexityBlocked(s) && (v.intent === 'askComplexity' || rephrases || asksAboutComplexity(words))) return 'complexity asked twice';
  if (praisesUnstatedComplexity(s, v, words)) return 'go-ahead without a time claim';
  // "Go ahead" is about coding: in the follow-up or the wrap-up there is nothing to go ahead with.
  if (v.intent === 'goAhead' && s.phase !== 'discussing' && s.phase !== 'coding') return 'go-ahead out of place';
  // A go-ahead that asks the complexity is mislabelled: as a go-ahead it would close the question it asks.
  if (v.intent === 'goAhead' && asksAboutComplexity(words)) return 'go-ahead that asks the complexity';
  if (v.intent === 'askWalkthrough' && s.verifiedSinceEdit) return 'walkthrough covered';
  if (v.intent === 'askEdgeCases' && s.checklist.edgeCases !== undefined) return 'edge cases covered';
  const norm = normalise(words);
  if (ctx.recent.slice(-3).some((line) => normalise(line) === norm)) return 'repeats a recent line';
  if (ctx.recent.slice(-3).some((line) => sameQuestion(line, words))) return 'repeats a recent question';
  if (v.intent === 'encourage' && ctx.encourageBefore !== null && s.now - ctx.encourageBefore < ENCOURAGE_COOLDOWN_SEC) {
    return 'encourage cooldown';
  }
  if (brief.mandatory && brief.fallback.say) {
    const lower = words.toLowerCase();
    if (anchors(brief.fallback.say).some((a) => !lower.includes(a.toLowerCase()))) return 'mandatory facts missing';
  }
  if (sentenceCount(words) > MAX_SENTENCES || wordCount(words) > MAX_WORDS) return 'too long';
  return null;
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

/** The open question as it stood before the turn: an accepted silence leaves it exactly so. */
function pendingSnapshot(s: State) {
  return {
    pending: s.pending, pendingAt: s.pendingAt, pendingFor: s.pendingFor, seq: s.v3.pendingSeq,
    playedAt: s.v3.pendingPlayedAt, line: s.v3.pendingLine, failAnswers: s.v3.failAnswers,
  };
}

function restorePending(s: State, p: ReturnType<typeof pendingSnapshot>): void {
  s.pending = p.pending;
  s.pendingAt = p.pendingAt;
  s.pendingFor = p.pendingFor;
  s.v3.pendingSeq = p.seq;
  s.v3.pendingPlayedAt = p.playedAt;
  s.v3.pendingLine = p.line;
  s.v3.failAnswers = p.failAnswers;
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

/** Layer-1 categories of a turn said to the interviewer (wave 6, decision 2). */
const TO_INTERVIEWER: readonly UtteranceCategory[] = [
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'repeat', 'slower', 'timeAsk', 'howToSay', 'done',
];

/**
 * By layer 1's own reading (the rule classification, not the brain's), a reply is owed and layer 1
 * has a line for it. A model's silence must not take that reply away: "…let me run it first" read
 * as `startCoding` got no reply on the device (wave 6, decision 2), and an answer to "Can you see
 * why?" with `answersPending: false` got 90 s of silence (wave 7, decision 1, B1). A cut-off turn, a
 * filler and thinking aloud are not owed a reply by layer 1's reading, so their silence stands.
 */
function layer1Owes(s: State, request: BriefRequest): boolean {
  const { brief, read } = computeBrief(s, request);
  if (!read || read.filler || brief.fallback.move === 'silent') return false;
  return brief.mustReply || TO_INTERVIEWER.includes(read.effective);
}

/**
 * Wave 7, decision 1b: whatever the verdict is (silent, words a guard rejects, a mislabelled kind),
 * a turn layer 1's own reading must reply to ends with a line: the verdict's accepted words, or
 * else layer 1's line from its own reading. Whether the words are accepted is tried on a copy.
 */
export function onTurnEvent(s: State, t: Turn, ev: TurnEvent): TurnResult | null {
  const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
  const verdict = cleanVerdict(ev.brain);
  if (!verdict || !layer1Owes(s, request)) return decide(s, t, ev, verdict);
  if (verdict.act !== 'reply' || verdict.say === null) return decide(s, t, ev, null);
  const trial = structuredClone(t);
  const tried = decide(structuredClone(s), trial, ev, verdict);
  const spoken = tried !== null && tried.rejected === null && trial.out.words === 'brain' && trial.out.say !== null;
  return decide(s, t, ev, spoken ? verdict : null);
}

function decide(s: State, t: Turn, ev: TurnEvent, verdict: BrainVerdict | null): TurnResult | null {
  const request = { at: t.at, heardAt: t.heard, turn: ev.turn, facts: ev.facts };
  const info = verdict ? infoFrom(verdict, ev.turn) : ev.turn.info;
  const { brief, read } = computeBrief(s, request, info, verdict, brainAnswers);
  if (!read || read.filler) return null;
  // One rule: the brief recomputed for this event, with the brain's classification, says whether a reply is owed.
  const mustReply = brief.mustReply;
  const snap = askingSnapshot(s);
  const prePending = pendingSnapshot(s);
  const recent = [...s.v3.recent];
  const pre = s.pending;
  const answered = brief.answersPending;
  const preSeq = s.v3.pendingSeq;
  const preSay = { say: s.lastSay, move: s.lastMove };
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
  const words = verdict.act === 'reply' ? verdict.say : null;
  if (fixedEffect) return { brief, mustReply, rejected: 'judge' };

  if (words === null) {
    // A deliberate silence stands when no reply is owed and no fixed move is due.
    if (verdict.guardNote !== null || mustReply || brief.mandatory) return { brief, mustReply, rejected: verdict.guardNote ?? 'silent' };
    restoreAsking(s, snap);
    // No reply is owed, so the turn did not answer the open question: it stays open as it was.
    restorePending(s, prePending);
    s.lastSay = preSay.say;
    s.lastMove = preSay.move;
    Object.assign(t.out, {
      move: 'silent', say: null, effects: fallback.effects.filter((e) => e !== 'answerQuestion'), hintLevel: null,
      replayRate: null, askChip: false, words: 'brain', intent: null,
    });
    return { brief, mustReply, rejected: null };
  }
  const rejected = guardReason(s, brief, verdict, words, {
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
    if (intent === 'hint' && brief.hint) t.out.hintLevel = brief.hint.level;
    if (intent === 'encourage') s.v3.lastEncourageAt = t.at;
    s.lastSay = words;
    const next = pendingAfter(s, intent, words, { pre, answered, fallbackAsked });
    if (next !== null && (next === 'complexity' || next === 'timeComplexity' || next === 'spaceComplexity')) {
      if (s.claims.time === null) owe(s, 'time', t.at);
      if (s.claims.space === null) owe(s, 'space', t.at);
      if (s.phase === 'discussing') s.complexityAskedBeforeCoding = true;
    }
    if (next !== null && words.includes('?')) setPending(s, next, t.at);
    else if (next !== s.pending) setPending(s, next, t.at);
  }
  s.lastSay = words;
  s.lastMove = t.out.move;
  s.lastLineAt = t.at;
  if (s.v3.pendingSeq !== preSeq && s.pending !== null) s.v3.pendingLine = words;
  if (intent === 'answer') s.v3.told = [...s.v3.told, words].slice(-8);
  // Decision 3 (wave 6): a question of the brain's own, with nothing else pending, is owed an answer's reply.
  if (/\?\s*$/.test(words) && s.pending === null) s.v3.brainAsked = { line: words, at: t.at, playedAt: null };
  t.out.words = 'brain';
  t.out.intent = intent;
  return { brief, mustReply, rejected: null };
}
