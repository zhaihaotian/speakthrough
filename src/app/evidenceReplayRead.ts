// Reading an evidence replay (split out of evidenceReplayDriver.ts, which re-exports it): the
// policy's steps, the transcript, and the rows of the owner's before/after page.

import type { PolicyEvent, TranscriptLine } from '@/contracts';
import { lastSegOfDraft } from './evidenceReplayDriver';
import type { PolicyStep, Replay } from './evidenceReplayDriver';

export type TurnStep = PolicyStep & { event: Extract<PolicyEvent, { kind: 'turn' }> };

export function turnSteps(r: Replay): TurnStep[] {
  return r.steps.filter((s): s is TurnStep => s.event.kind === 'turn');
}

/** The 'turn' dispatch of the turn ending with segment `lastSeg` (by its draft). */
export function turnStep(r: Replay, lastSeg: number): TurnStep | undefined {
  return turnSteps(r).find((s) => lastSegOfDraft(s.event.turn.draft) === lastSeg);
}

export function lines(r: Replay): TranscriptLine[] {
  return r.h.view().lines;
}

export function interviewerLines(r: Replay): TranscriptLine[] {
  return lines(r).filter((l) => l.who === 'interviewer');
}

/** Interviewer lines whose time lies in [from, to) seconds. */
export function interviewerBetween(r: Replay, from: number, to: number): TranscriptLine[] {
  return interviewerLines(r).filter((l) => l.t >= from && l.t < to);
}

/** The candidate line of the turn ending with segment `lastSeg`. */
export function candidateLine(r: Replay, lastSeg: number): TranscriptLine | undefined {
  const step = turnStep(r, lastSeg);
  return step ? lines(r).find((l) => l.id === step.event.turn.id) : undefined;
}

/** The interviewer lines spoken in reply to a turn: after its line, before the next candidate line. */
export function replyTo(r: Replay, lastSeg: number): TranscriptLine[] {
  const step = turnStep(r, lastSeg);
  return step ? replyToLine(r, step.event.turn.id) : [];
}

export function replyToLine(r: Replay, lineId: string): TranscriptLine[] {
  const all = lines(r);
  const i = all.findIndex((l) => l.id === lineId);
  if (i < 0) return [];
  const out: TranscriptLine[] = [];
  for (const l of all.slice(i + 1)) {
    if (l.who === 'you') break;
    if (l.who === 'interviewer') out.push(l);
  }
  return out;
}

/** The 'spoken' events, in order. */
export function spokenSteps(r: Replay): (PolicyStep & { event: Extract<PolicyEvent, { kind: 'spoken' }> })[] {
  return r.steps.filter((s): s is PolicyStep & { event: Extract<PolicyEvent, { kind: 'spoken' }> } => s.event.kind === 'spoken');
}

/** One line of the replayed conversation for the owner's before/after page (REPLAY_OUT). */
export interface ConversationRow {
  t: number;
  who: TranscriptLine['who'];
  text: string;
  heardAs: string | null;
  tag: string | null;
  move: string | null;
  words: 'bank' | 'brain' | null;
  engine: string | null;
}

export function conversation(r: Replay): ConversationRow[] {
  const moves = new Map<string, string>();
  for (const s of spokenSteps(r)) if (s.event.outcome !== 'dropped') moves.set(s.event.line, s.event.move);
  return lines(r).map((l) => ({
    t: l.t,
    who: l.who,
    text: l.text,
    heardAs: l.heardAs ?? null,
    tag: l.tag,
    move: l.who === 'interviewer' ? moves.get(l.text) ?? null : null,
    words: l.who === 'interviewer' ? l.words ?? 'bank' : null,
    engine: l.who === 'interviewer' ? l.source : l.who === 'you' ? l.heardBy ?? null : null,
  }));
}
