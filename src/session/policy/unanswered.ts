// Wave 10, decisions 1 and 2 (the owner: "there should be no rule-based reply"): in hybrid mode the
// 'turn' event carries `rulesMaySpeak: false`, and layer 1 no longer words a reaction to what the
// candidate said. When layer 1 alone would react and no usable model words came, the decision is
// `unanswered`: nothing said, no effects, the state as before the event, so the session can ask the
// model again for the same turn. Layer 1 still says what is not a reaction (see `isReaction`).

import type { Decision, TurnBrief } from '@/contracts';
import { marks, setMark } from './spoken';
import type { State } from './state';
import type { Turn } from './turn';
import { emptyDecision } from './turn';

/**
 * What the engine remembers across dispatches about turns that went unanswered, outside the
 * policy's state (an unanswered decision leaves that state exactly as it was). Only the turns whose
 * verdict was silent are kept: a second silent verdict for the same turn (same id, same text) is
 * the model's reading, given twice.
 */
export interface TurnMemo {
  silent: string[];
  /**
   * Wave 12, decision P3: turns (same id, same text) whose first attempt asked for a hint where none
   * was allowed: the next attempt's brief allows the next rung. Absent on older memos.
   */
  hints?: string[];
}

const KEEP_SILENT = 8;

export function createTurnMemo(): TurnMemo {
  return { silent: [], hints: [] };
}

function memoKey(turn: { id: string; text: string }): string {
  return `${String(turn.id)}\u0000${String(turn.text)}`;
}

/** True when this very turn already had a silent verdict that left it unanswered. */
export function silentBefore(memo: TurnMemo, turn: { id: string; text: string }): boolean {
  return memo.silent.includes(memoKey(turn));
}

export function noteSilent(memo: TurnMemo, turn: { id: string; text: string }): void {
  const key = memoKey(turn);
  if (!memo.silent.includes(key)) memo.silent = [...memo.silent, key].slice(-KEEP_SILENT);
}

/** P3: the hint for this turn was granted (its next attempt may give it). */
export function hintGranted(memo: TurnMemo, turn: { id: string; text: string }): boolean {
  return (memo.hints ?? []).includes(memoKey(turn));
}

export function grantHintFor(memo: TurnMemo, turn: { id: string; text: string }): void {
  const key = memoKey(turn);
  const hints = memo.hints ?? [];
  if (!hints.includes(key)) memo.hints = [...hints, key].slice(-KEEP_SILENT);
}

/**
 * Layer 1's decision for a turn is a reaction to what the candidate said: it says a line, or hands
 * the turn to the clarifier ('answerQuestion'), and none of the exceptions of decision 1 applies:
 * - the turn goes to the judge ("I'm done"),
 * - the line is fixed by the state machine (`brief.mandatory`: the judge's facts, a follow-up, the
 *   self-assessment, the wrap-up, the time lines, the finish),
 * - a replay of a line already said ("say that again", "more slowly").
 */
export function isReaction(out: Decision, brief: TurnBrief): boolean {
  if (out.effects.includes('judge') || brief.mandatory) return false;
  if (out.move === 'repeat' || out.replayRate !== null) return false;
  return out.say !== null || out.effects.includes('answerQuestion');
}

/** The decision of decision 2: nothing said, no effects, no checks; the engine restores the state. `why`: wave 10b. */
export function markUnanswered(t: Turn, why: string | null): void {
  t.out = { ...emptyDecision(), unanswered: true, unansweredWhy: why };
}

/** What a line of layer 1 set in motion when it decided to speak, put back if it is not said. */
export interface LineSnapshot {
  lastSay: string | null;
  lastMove: State['lastMove'];
  lastLineAt: number;
  pending: State['pending'];
  pendingAt: number;
  pendingFor: number | null;
  pendingSeq: number;
  pendingPlayedAt: number | null;
  pendingLine: string | null;
  failAnswers: number;
  owed: State['owed'];
  owedAt: State['owedAt'];
  marks: ReturnType<typeof marks>;
  followUpHinted: number | null | undefined;
}

export function lineSnapshot(s: State): LineSnapshot {
  return {
    lastSay: s.lastSay, lastMove: s.lastMove, lastLineAt: s.lastLineAt, pending: s.pending, pendingAt: s.pendingAt,
    pendingFor: s.pendingFor, pendingSeq: s.v3.pendingSeq, pendingPlayedAt: s.v3.pendingPlayedAt, pendingLine: s.v3.pendingLine,
    failAnswers: s.v3.failAnswers, owed: { ...s.owed }, owedAt: { ...s.owedAt }, marks: marks(s), followUpHinted: s.v3.followUpHinted,
  };
}

/**
 * Decision 2, the second silent verdict on a turn that is not owed a reply: the silence stands.
 * Layer 1's reading of the turn is kept (a plan, a claim, a phase change), but its line is not
 * said, so what only that line did is put back: the question it asked, the hint or check-in it
 * counted, the "last line". A question the turn answered stays answered.
 */
export function unsay(s: State, t: Turn, b: LineSnapshot, answered: boolean): void {
  if (t.out.move === 'silent' && t.out.say === null && t.out.effects.length === 0) return;
  s.lastSay = b.lastSay;
  s.lastMove = b.lastMove;
  s.lastLineAt = b.lastLineAt;
  s.owed = b.owed;
  s.owedAt = b.owedAt;
  if (s.v3.followUpHinted !== b.followUpHinted) s.v3.followUpHinted = b.followUpHinted ?? null;
  const now = marks(s);
  for (const key of Object.keys(b.marks) as (keyof typeof now)[]) {
    if (Number(now[key]) > Number(b.marks[key])) setMark(s, key, b.marks[key]);
  }
  if (s.v3.pendingSeq !== b.pendingSeq) {
    s.pending = answered ? null : b.pending;
    s.pendingAt = answered ? t.at : b.pendingAt;
    s.pendingFor = answered ? null : b.pendingFor;
    s.v3.pendingSeq = b.pendingSeq + (answered ? 1 : 0);
    s.v3.pendingPlayedAt = answered ? null : b.pendingPlayedAt;
    s.v3.pendingLine = answered ? null : b.pendingLine;
    s.v3.failAnswers = b.failAnswers;
  }
  t.out = { ...emptyDecision(), checks: t.out.checks, tag: t.out.tag };
}
