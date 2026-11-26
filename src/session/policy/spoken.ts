// What happened to a decided line (v0.3 'spoken' event) and who holds the floor ('floor'). A
// question counts from the end of its playback; a dropped line was never said: its question was
// never asked, its cooldown never started, and a reply it carried is still owed.

import type { Decision, InterviewPhase, InterviewerMove, PolicyEvent } from '@/contracts';
import { AFTER_ACK_SEC, markActivity, setPending } from './state';
import type { State } from './state';
import { PARK_AFTER_REPHRASE, PARK_LINES } from './talkLines';
import type { MarkChange, Marks, SaidEntry } from './v3state';

function isParkLine(line: string): boolean {
  return (PARK_LINES as readonly string[]).includes(line) || line.endsWith(PARK_AFTER_REPHRASE);
}

const KEEP_SAID = 12;
const KEEP_RECENT = 10;
const KEEP_DROPPED = 3;

export function onFloor(s: State, at: number, open: boolean): void {
  s.v3.floorOpen = open === true;
  // Talking is a sign of life: it ends a stuck episode like any edit or utterance.
  if (s.v3.floorOpen) markActivity(s, at);
}

function findEntry(s: State, move: string, line: string): number {
  const said = s.v3.said;
  for (let i = said.length - 1; i >= 0; i -= 1) {
    const e = said[i];
    if (e && (e.line === null ? e.move === move : e.line === line)) return i;
  }
  for (let i = said.length - 1; i >= 0; i -= 1) if (said[i]?.move === move) return i;
  return -1;
}

export function onSpoken(s: State, at: number, move: string, line: string, outcome: string): void {
  s.v3.sawSpoken = true;
  const index = findEntry(s, move, typeof line === 'string' ? line : '');
  const entry = index >= 0 ? s.v3.said[index] : undefined;
  if (index >= 0) s.v3.said.splice(index, 1);
  const said = outcome === 'played' || outcome === 'interrupted';
  const brainAsked = s.v3.brainAsked;
  if (brainAsked !== null && line === brainAsked.line) {
    // Counted from the end of its playback; a dropped question was never asked.
    s.v3.brainAsked = said ? { ...brainAsked, playedAt: at } : outcome === 'dropped' ? null : brainAsked;
  }
  if (said) {
    // Something was said since: a dropped reply is no longer the thing to say next.
    s.v3.droppedReply = null;
    if (typeof line === 'string' && line.trim() !== '') s.v3.lastSpokenLine = line;
    if (typeof line === 'string' && /\?\s*$/.test(line)) s.v3.heardOtherQuestion = !asksPending(s, entry);
    s.lastLineAt = Math.max(s.lastLineAt, at);
    // A line decided before the first v0.3 event has no entry: its words still identify the question.
    const asked = entry
      ? entry.pendingSeq !== null && entry.pendingSeq === s.v3.pendingSeq
      : s.v3.pendingPlayedAt === null && line === s.v3.pendingLine;
    if (asked && s.pending !== null) {
      s.pendingAt = Math.max(s.pendingAt, at);
      s.v3.pendingPlayedAt = at;
      if (typeof line === 'string' && line.trim() !== '') s.v3.pendingLine = line;
    }
    if (!entry) return;
    if (entry.owedReply) s.v3.owedReply = false;
    if (move === 'answer' && typeof line === 'string' && line.trim() !== '') s.v3.told = [...s.v3.told, line].slice(-8);
    return;
  }
  if (outcome !== 'dropped' || !entry) return;
  undoDropped(s, entry);
  if (entry.move === 'followUp') followUpNotAsked(s, at);
}

/**
 * Third replay of wave 12: the next follow-up's line (its lead-in and question) was dropped because
 * the candidate spoke ("Are we done now?"); the controller then never reports it as asked, and the
 * follow-up stayed "about to be asked" for ever: no follow-up, no wrap-up until End. It was never
 * offered: the next step comes again after the usual pause (or at once, for the turn that dropped it).
 */
function followUpNotAsked(s: State, at: number): void {
  if (s.phase !== 'followUp' || !s.followUps.awaitingAsk) return;
  // Fourth replay: a turn carried the follow-up again; its line is still on its way.
  if (s.v3.said.some((e) => e.move === 'followUp')) return;
  s.followUps.awaitingAsk = false;
  s.followUps.offered = Math.max(0, s.followUps.offered - 1);
  s.followUps.nextAt = at + AFTER_ACK_SEC;
}

/** The played line asked the pending question: it set it, or said it again on purpose. */
function asksPending(s: State, e: SaidEntry | undefined): boolean {
  if (!e || e.pendingSeq === null || e.pendingSeq !== s.v3.pendingSeq || s.pending === null) return false;
  return e.setsPending === true || e.move === 'repeat' || e.move === 'rephraseLast';
}

function undoDropped(s: State, e: SaidEntry): void {
  if (e.line !== null && isParkLine(e.line)) s.v3.parkOwed = true;
  if (e.line !== null) s.v3.dropped = [...(s.v3.dropped ?? []), e.line].slice(-KEEP_DROPPED);
  const asked = e.pendingSeq !== null && e.pendingSeq === s.v3.pendingSeq ? s.pending : null;
  s.v3.droppedReply = e.turnText !== undefined && e.line !== null ? { entry: e, pending: asked } : null;
  // A dropped re-ask leaves the question as it was: the candidate heard it once already.
  if (e.pendingSeq !== null && e.pendingSeq === s.v3.pendingSeq && s.pending !== null && e.heardBefore) {
    // A re-ask worded as a new question of the same kind: the earlier wording was heard, so the
    // question stays open as it was then (wave-7 integration: otherwise a talked-into re-ask of the
    // approach question left the explanation that followed with nothing to answer).
    s.pendingAt = e.heardBefore.at;
    s.v3.pendingPlayedAt = e.heardBefore.playedAt;
    s.v3.pendingLine = e.heardBefore.line;
  } else if (e.pendingSeq !== null && e.pendingSeq === s.v3.pendingSeq && s.pending !== null && e.askedAgain !== true) {
    const pending = s.pending;
    setPending(s, null, s.now);
    if (e.reask && e.line !== null) s.v3.reask = { move: e.reask.move, line: e.line, pending };
  }
  if (e.approachFirst) {
    s.approachAsked = false;
    s.v3.approachFirstDue = true;
    if (s.phase === 'discussing' && e.phaseBefore === 'coding') s.phase = 'coding';
  }
  if (e.encourageBefore !== undefined) s.v3.lastEncourageAt = e.encourageBefore;
  // A mark is put back only while it still holds what this line set (nothing newer changed it).
  for (const c of e.started ?? []) if (marks(s)[c.key] === c.after) setMark(s, c.key, c.before);
  if (e.owedReply) s.v3.owedReply = true;
  // Such a re-ask may have been heard in part (talked into), and it stays in the transcript: the
  // next re-ask must not be the same words again (wave 6, decision 6).
  if (e.line !== null && !e.heardBefore) {
    const at = s.v3.recent.lastIndexOf(e.line);
    if (at >= 0) s.v3.recent.splice(at, 1);
    if (s.lastSay === e.line) {
      s.lastSay = e.lastSayBefore;
      s.lastMove = e.lastMoveBefore;
    }
    // A later line that followed this one now follows what came before it: a dropped line must not
    // come back as "the last thing said" when that later line is dropped too.
    for (const later of s.v3.said) {
      if (later.lastSayBefore === e.line) {
        later.lastSayBefore = e.lastSayBefore;
        later.lastMoveBefore = e.lastMoveBefore;
      }
    }
  }
}

export function marks(s: State): Marks {
  return {
    hintLevel: s.hintLevel, hintsUsed: s.checklist.hintsUsed, hintsExhaustedSaid: s.hintsExhaustedSaid,
    checkedIn: s.stuck.checkedIn, hinted: s.stuck.hinted, warnDone: s.time.warnDone, scopeCutDone: s.time.scopeCutDone,
    halfDone: s.time.halfDone, complexityAsks: s.v3.complexityAsks, complexityGoOn: s.v3.complexityGoOn,
    complexityAsksAfter: s.v3.complexityAsksAfter,
  };
}

export function setMark(s: State, key: keyof Marks, value: number | boolean): void {
  const n = Number(value);
  const b = value === true;
  switch (key) {
    case 'hintLevel': s.hintLevel = n; break;
    case 'hintsUsed': s.checklist.hintsUsed = n; break;
    case 'hintsExhaustedSaid': s.hintsExhaustedSaid = b; break;
    case 'checkedIn': s.stuck = { ...s.stuck, checkedIn: b }; break;
    case 'hinted': s.stuck = { ...s.stuck, hinted: b }; break;
    case 'warnDone': s.time.warnDone = b; break;
    case 'scopeCutDone': s.time.scopeCutDone = b; break;
    case 'halfDone': s.time.halfDone = b; break;
    case 'complexityAsks': s.v3.complexityAsks = n; break;
    case 'complexityGoOn': s.v3.complexityGoOn = b; break;
    case 'complexityAsksAfter': s.v3.complexityAsksAfter = n; break;
    default:
  }
}

/** Marks this decision set (false → true, or a count that went up); a reset by candidate activity is not one. */
function started(b: Marks, a: Marks): MarkChange[] {
  const out: MarkChange[] = [];
  for (const key of Object.keys(b) as (keyof Marks)[]) {
    const was = b[key];
    const now = a[key];
    if (was !== now && Number(now) > Number(was)) out.push({ key, before: was, after: now });
  }
  return out;
}

export interface Before {
  lastSay: string | null;
  lastMove: InterviewerMove | null;
  pendingSeq: number;
  pending: State['pending'];
  pendingAt: number;
  pendingPlayedAt: number | null;
  pendingLine: string | null;
  lastEncourageAt: number | null;
  phase: InterviewPhase;
  approachAsked: boolean;
  marks: Marks;
}

export function before(s: State): Before {
  return {
    lastSay: s.lastSay, lastMove: s.lastMove, pendingSeq: s.v3.pendingSeq, pending: s.pending, pendingAt: s.pendingAt,
    pendingPlayedAt: s.v3.pendingPlayedAt, pendingLine: s.v3.pendingLine, lastEncourageAt: s.v3.lastEncourageAt, phase: s.phase,
    approachAsked: s.approachAsked, marks: marks(s),
  };
}

/**
 * The brain's own question, said while an older question stays open (wave 8b review, M-1): "What
 * would you store for each amount?" carries the approach question but does not ask it, so its
 * answer is not an attempt at the approach. The brain asks the open question only by rewording it
 * (rephraseLast), a confirm that asks for the plan or a checklist ask, or when its question is a new one.
 */
function asksOwnQuestion(d: Decision, b: Before, s: State): boolean {
  if (d.words !== 'brain' || b.pending === null || b.pending !== s.pending) return false;
  return !ASKS_OPEN.has(d.intent ?? 'ack');
}

/** Brain intents whose question is the open one (its rewording, a plan confirm, the checklist asks). */
const ASKS_OPEN: ReadonlySet<string> = new Set(['rephraseLast', 'confirm', 'askComplexity', 'askWalkthrough', 'askEdgeCases']);

/** After every v0.3 decision that speaks: remember it until the controller says what became of it. */
export function remember(s: State, event: PolicyEvent, d: Decision, b: Before, owedReply: boolean): void {
  // A turn handed to the judge or ending the interview has had its reply: nothing is owed any more.
  if (event.kind === 'turn' && d.effects.some((e) => e === 'judge' || e === 'finish')) s.v3.owedReply = false;
  if (d.move === 'silent') return;
  const asksAgain = d.move === 'repeat' || d.move === 'rephraseLast' || (d.say !== null && d.say.includes('?'));
  const setNow = s.v3.pendingSeq !== b.pendingSeq;
  const pendingSeq = s.pending !== null && (setNow || asksAgain) ? s.v3.pendingSeq : null;
  const pipeline = d.move === 'askFailingInput' || d.move === 'pointAtBug';
  // A dropped wrap-up question would leave the wrap-up waiting on nothing: it is asked again.
  const wrap = s.phase === 'wrapUp' && s.pending !== null && setNow
    && (d.move === 'selfAssess' || d.move === 'wrapUp' || d.move === 'askComplexity');
  const entry: SaidEntry = {
    line: d.move === 'repeat' ? null : d.say,
    move: d.move,
    pendingSeq,
    askedAgain: pendingSeq !== null && !setNow && s.v3.pendingPlayedAt !== null,
    setsPending: pendingSeq !== null && setNow && !asksOwnQuestion(d, b, s),
    heardBefore: pendingSeq !== null && setNow && b.pending !== null && b.pending === s.pending && b.pendingPlayedAt !== null
      ? { at: b.pendingAt, playedAt: b.pendingPlayedAt, line: b.pendingLine }
      : undefined,
    owedReply,
    lastSayBefore: b.lastSay,
    lastMoveBefore: b.lastMove,
    encourageBefore: s.v3.lastEncourageAt !== b.lastEncourageAt ? b.lastEncourageAt : undefined,
    approachFirst: d.move === 'askApproachFirst',
    phaseBefore: b.phase,
    reask: pipeline && s.pending === 'failingInput' && (event.kind === 'judged' || event.kind === 'tick')
      ? { move: d.move, pending: 'failingInput' }
      : wrap && s.pending !== null ? { move: d.move, pending: s.pending } : null,
    started: started(b.marks, marks(s)),
    ...(event.kind === 'turn' && typeof event.turn?.text === 'string' ? { turnText: event.turn.text } : {}),
  };
  s.v3.said = [...s.v3.said, entry].slice(-KEEP_SAID);
  if (d.say !== null && d.replayRate === null) s.v3.recent = [...s.v3.recent, d.say].slice(-KEEP_RECENT);
}
