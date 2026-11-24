// The safety net of reply-always (lead decision 1, wave 5): a turn read as cut off mid-sentence gets
// no reaction at first, because the rest of the sentence may follow. When nothing follows within
// CUT_OFF_REPLY_SEC of its close, it was the whole answer after all: a tick decides it again as a
// finished turn, so a finished answer that only looked cut off is never met with silence.

import type { CandidateTurn, CodeFacts, UtteranceInfo } from '@/contracts';
import { runLayer1 } from './brief';
import type { State } from './state';
import { asFinished, readTurn } from './turnReading';
import type { TurnReading } from './turnReading';
import type { Turn } from './turn';

/** How long a half sentence waits for its rest before it is answered as it is. */
export const CUT_OFF_REPLY_SEC = 5;

/** After every non-filler turn: keep it when it was read as cut off, forget the older one either way. */
export function noteTurn(
  s: State, read: TurnReading, turn: CandidateTurn, info: UtteranceInfo, facts: CodeFacts, value: string | null,
  at: number, heard: number,
): void {
  s.v3.cutOff = read.unfinished
    ? { turn, info, facts, value, closedAt: at, heard, pendingSeq: s.v3.pendingSeq }
    : null;
}

/**
 * On a tick: the kept half sentence, decided again as finished once its wait is over and the floor
 * is free. Returns whether that decision owed a reply, or null when there was nothing to decide.
 */
export function cutOffTick(s: State, t: Turn): boolean | null {
  const cut = s.v3.cutOff;
  if (cut === null || s.v3.floorOpen || t.at - cut.closedAt < CUT_OFF_REPLY_SEC) return null;
  s.v3.cutOff = null;
  // They moved on: back to the code since (an answer now would talk over their typing, review m4),
  // or the interviewer asked something new, so the half sentence no longer answers anything. An
  // edit that only cleared the question is the first case, not a new question.
  if (s.lastEditAt > cut.closedAt) return null;
  if (cut.pendingSeq !== s.v3.pendingSeq && s.pending !== null) return null;
  const read = asFinished(readTurn(s, cut.turn, cut.info, cut.heard));
  if (read.filler) return null;
  const owed = read.addressed || read.answersPending || read.answersBrain || s.v3.owedReply;
  t.heard = cut.heard;
  s.handlingHeard = cut.heard;
  try {
    runLayer1(s, t, cut.turn, read, cut.facts, cut.value);
  } finally {
    s.handlingHeard = null;
  }
  return t.out.move === 'silent' ? null : owed;
}
