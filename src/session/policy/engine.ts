// The policy engine: one state, one synchronous dispatch. No timers, no Date, no randomness, no
// I/O: time enters only through event.at, so the same events always give the same decisions.

import type { Decision, InterviewerMove, Policy, PolicyEvent, PolicyInit, TurnBrief } from '@/contracts';
import { openingLine } from '../lines';
import { onCodeChanged } from './approach';
import { computeBrief } from './brief';
import { onDone } from './done';
import { noteCodeVersion, noteRun } from './flow';
import { countComplexityAsk } from './parking';
import { onJudged, onReviewed, onRun } from './pipeline';
import { before, onFloor, onSpoken, remember } from './spoken';
import { createState, markActivity, setPending, toView } from './state';
import type { State } from './state';
import { onTurnEvent } from './supervise';
import { cutOffTick } from './cutOff';
import { onTick, syncClock } from './tick';
import { sameLine } from './cues';
import { GO_ON, REASK, rephraseFor } from './talkLines';
import { newTurn, say } from './turn';
import { createTurnMemo, hintGranted } from './unanswered';
import type { TurnMemo } from './unanswered';
import { variant } from './v3state';
import type { Turn } from './turn';
import { answerQuestion, onUtterance } from './utterance';
import { doneWithFollowUp, onEndPressed, onFollowUpAsked } from './wrap';

export interface EngineHooks {
  /**
   * Called when the last-resort guard had to drop a line because it was the question asked just
   * before. The rules are written so this never happens; tests pass a hook that throws.
   */
  onRepeatedQuestion?: (line: string) => void;
  /** Tests only (wave 10): the state after every dispatch, to prove what a decision left unchanged. */
  inspect?: (s: Readonly<State>) => void;
}

/** Moves that ask the candidate for something. The same one is never said twice in a row. */
const QUESTIONS: ReadonlySet<InterviewerMove> = new Set<InterviewerMove>([
  'askApproachFirst', 'askComplexity', 'challengeComplexity', 'pushOptimize', 'askWalkthrough', 'checkIn',
  'hint', 'scopeCut', 'askFailingInput', 'pointAtBug', 'askOtherCases', 'selfAssess', 'wrapUp',
]);

/** Events whose lines nobody asked for right now: they wait for the floor (v0.3). */
const UNPROMPTED_EVENTS: ReadonlySet<PolicyEvent['kind']> = new Set<PolicyEvent['kind']>(['tick', 'codeChanged']);

/**
 * When the candidate did what the event reports. Only an utterance or a turn can be older than its
 * event: it was heard, then waited its turn. A missing or impossible `heardAt` is the event time.
 */
function heardAt(event: PolicyEvent | null | undefined, at: number): number {
  if ((event?.kind !== 'utterance' && event?.kind !== 'turn') || !Number.isFinite(event.heardAt)) return at;
  return Math.min(event.heardAt, at);
}

/** Handles the event; returns true when it was a turn that required a reply. */
function handle(s: State, t: Turn, event: PolicyEvent, memo: TurnMemo): boolean {
  switch (event.kind) {
    case 'start':
      return false;
    case 'utterance':
      s.handlingHeard = event.heardAt;
      try {
        onUtterance(s, t, event.info);
      } finally {
        s.handlingHeard = null;
      }
      return false;
    case 'ask':
      s.v3.cutOff = null;
      // Ctrl+Enter or the chip: whatever the line was taken as, answer it as a question.
      markActivity(s, t.at);
      if (s.pending === 'checkIn') setPending(s, null, t.at);
      t.out.tag = 'question';
      answerQuestion(s, t);
      return false;
    case 'codeChanged':
      noteCodeVersion(s);
      onCodeChanged(s, t, Number(event.lines) || 0, Number(event.chars) || 0);
      return false;
    case 'run':
      noteRun(s, t.at, event.ok === true);
      onRun(s, t);
      return false;
    case 'doneButton':
      s.v3.cutOff = null;
      if (s.phase === 'followUp') doneWithFollowUp(s, t);
      else onDone(s, t, false);
      return false;
    case 'judged':
      onJudged(s, t, event.version, event.result);
      return false;
    case 'reviewed':
      onReviewed(s, t, event.version, event.review);
      return false;
    case 'followUpAsked':
      onFollowUpAsked(s, t, event.index);
      return false;
    case 'tick': {
      // A half sentence nothing followed is answered first: it is a reply, owed like one.
      const owed = cutOffTick(s, t);
      if (owed !== null) return owed;
      onTick(s, t);
      return false;
    }
    case 'endPressed':
      s.v3.cutOff = null;
      onEndPressed(s, t);
      return false;
    case 'turn':
      return onTurnEvent(s, t, event, memo)?.mustReply ?? false;
    case 'spoken':
      onSpoken(s, t.at, event.move, event.line, event.outcome);
      return false;
    case 'floor':
      onFloor(s, t.at, event.open);
      return false;
    default:
      return false;
  }
}

/** Moves that say a line again on purpose (a replay, the question again more slowly). */
const SAYS_AGAIN_ON_PURPOSE: ReadonlySet<InterviewerMove> = new Set<InterviewerMove>(['repeat', 'rephraseLast', 'opening']);

/** The decided line is the one said last, word for word (wave 6, decision 6). */
function saysAgain(s: State, t: Turn, lastSaid: string | null): boolean {
  const line = t.out.say;
  if (line === null || t.out.replayRate !== null || SAYS_AGAIN_ON_PURPOSE.has(t.out.move)) return false;
  // The opener set aside: "How would you solve it?" repeats "Okay. How would you solve it?" (wave 8, decision 4).
  return [lastSaid, s.v3.lastSpokenLine].some((l) => l !== null && sameLine(l, line));
}

/**
 * Never the same line twice in a row, whatever produced it (decision 6): a shorter line with the
 * same question (the lead-in sentence left out); for a question with no lead-in, its other wording
 * (review m1: "Okay, go on." would drop the question while it stays pending); else a "go on".
 */
export function sayOtherwise(s: State, t: Turn, lastSaid: string | null): void {
  const old = t.out.say ?? '';
  const last = [lastSaid, s.v3.lastSpokenLine].filter((l): l is string => l !== null);
  const fresh = (line: string | null | undefined): line is string => !!line && line !== old && !last.some((l) => sameLine(l, line));
  const rest = old.slice(old.search(/[.!](?:\s|$)/) + 1).trim();
  const asks = s.pending !== null && s.v3.pendingLine === old ? s.pending : null;
  const reworded = asks === null ? undefined
    : [...(REASK[asks] ?? []), rephraseFor(asks, s.judge.failInput)].find(fresh);
  const same = fresh(rest) ? rest : reworded ?? null;
  const line = same ?? variant(s.v3, 'goOn', GO_ON, [...s.v3.recent, ...(lastSaid ? [lastSaid] : [])]);
  // A "go on" does not replace the open question: the brief still names the question asked.
  if (same !== null && s.v3.pendingLine === old) s.v3.pendingLine = line;
  if (s.lastSay === old) s.lastSay = line;
  t.out.say = line;
  if (same === null) t.out.move = 'ack';
}

/**
 * A line that ends in a question and leaves nothing pending (a hint's question, "Which part are you
 * unsure about?", the brain's own question) is owed its answer's reply, whoever wrote it (wave 6
 * decision 3, wave 8 decision 2). A replay or a rewording only says an older line again, and the
 * reply to an open question opens no new one (one level, no chain).
 */
function noteOpenQuestion(s: State, t: Turn): void {
  const line = t.out.say;
  if (line === null || s.pending !== null || t.out.replayRate !== null || SAYS_AGAIN_ON_PURPOSE.has(t.out.move)) return;
  if (t.answersOpen === true) return;
  if (/\?\s*$/.test(line)) s.v3.brainAsked = { line, at: t.at, playedAt: null, move: t.out.move };
}

function isV3(event: PolicyEvent): boolean {
  return event.kind === 'turn' || event.kind === 'spoken' || event.kind === 'floor';
}

/** Puts every field of the state back as it was in `saved` (the same object stays in use). */
function restore(s: State, saved: State): void {
  const target = s as unknown as Record<string, unknown>;
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, saved);
}

export function createEngine(init: PolicyInit, hooks: EngineHooks = {}): Policy {
  const s = createState(init);
  // Wave 10: kept outside the state, which an unanswered turn must leave exactly as it was.
  const memo = createTurnMemo();
  let hybridSeen = false;
  const step = (event: PolicyEvent): Decision => {
    // Event times never run backwards, whatever the caller's clock does.
    const at = Number.isFinite(event?.at) ? Math.max(event.at, s.now) : s.now;
    const t = newTurn(at, heardAt(event, at));
    // Before start and after finish nothing counts, not even for the clock.
    if (!event || s.ended || (!s.started && event.kind !== 'start')) return t.out;
    // Wave 10, decision 2: a hybrid turn may come back unanswered, with the state as before it.
    const asBefore = event.kind === 'turn' && event.rulesMaySpeak === false && s.started ? structuredClone(s) : null;
    s.now = at;
    if (!s.started) {
      s.started = true;
      s.phase = 'discussing';
      s.lastActivityAt = at;
      say(s, t, 'opening', openingLine(s.problem.spoken ?? '', s.cfg.totalSec), 'none');
      return t.out;
    }
    if (isV3(event)) s.v3.on = true;
    const lastSaid = s.lastSay;
    const b = before(s);
    syncClock(s, at);
    // Wave 12: a hybrid session (its turns come with rulesMaySpeak false) is remembered outside the
    // state, and shown to the rules only while an event is handled.
    if (event.kind === 'turn' && event.rulesMaySpeak === false) hybridSeen = true;
    if (hybridSeen) s.hybridNow = true;
    let mustReply: boolean;
    try {
      mustReply = handle(s, t, event, memo);
    } finally {
      delete s.hybridNow;
    }
    if (t.out.unanswered === true && asBefore !== null) {
      restore(s, asBefore);
      // Lead (wave 12 replay, wave 7 decision 3): the candidate spoke again after an earlier half
      // sentence, so that half sentence no longer waits for its "Go on." The restored state must
      // not bring the note back, or the next tick says "Go on." to a sentence they finished.
      if (event.kind === 'turn') s.v3.cutOff = null;
      t.out.words = 'bank';
      t.out.intent = null;
      t.out.unprompted = false;
      return t.out;
    }
    if (s.v3.on && saysAgain(s, t, lastSaid)) {
      if (QUESTIONS.has(t.out.move)) hooks.onRepeatedQuestion?.(t.out.say ?? '');
      sayOtherwise(s, t, lastSaid);
    }
    if (t.out.say !== null && t.out.say === lastSaid && QUESTIONS.has(t.out.move)) {
      hooks.onRepeatedQuestion?.(t.out.say);
      t.out.move = 'silent';
      t.out.say = null;
      t.out.rephrase = 'none';
      t.out.hintLevel = null;
    }
    if (s.v3.on) {
      noteOpenQuestion(s, t);
      // Every v0.3 decision says where its words come from and whether it waits for the floor.
      t.out.rephrase = 'none';
      t.out.words ??= 'bank';
      t.out.intent ??= null;
      t.out.unprompted = UNPROMPTED_EVENTS.has(event.kind) && t.out.move !== 'silent';
      countComplexityAsk(s, t.out, b.phase);
      remember(s, event, t.out, b, mustReply);
    }
    return t.out;
  };
  return {
    dispatch(event) {
      const d = step(event);
      hooks.inspect?.(s);
      return d;
    },
    view: () => toView(s),
    brief(request): TurnBrief {
      // Wave 12, P3: a hint granted on this turn's earlier attempt is allowed in this one's brief.
      const granted = request?.turn ? hintGranted(memo, request.turn) : false;
      if (!hybridSeen) return computeBrief(s, request, undefined, null, undefined, { granted }).brief;
      s.hybridNow = true;
      try {
        return computeBrief(s, request, undefined, null, undefined, { granted }).brief;
      } finally {
        delete s.hybridNow;
      }
    },
  };
}
