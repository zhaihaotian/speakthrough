// Which turns continue the one before them (split out of turnFlow.ts). A spoken turn that starts
// soon after the last one closed is read together with it when that one stopped mid-sentence
// (wave 6, decision 1) or the reply to it was not said because the candidate went on talking (a
// reply dropped before it started, wave 6 decision 4, or talked into, wave 7 decision 3). The
// transcript keeps each part as it was said; the model reads the joined text.
// A turn whose model call was stopped because the candidate spoke again is owed: the candidate's
// next turn is read with it, however it is closed (typed too). The hold-over carries at most ONE
// earlier turn (an owed joined turn holds over only its own new part), and a held-over turn older
// than HOLD_MAX_MS when the next turn closes is not joined.

import type { Turn } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import type { ClosedTurn } from './turns';

/** A continuation must start this soon after the last turn closed. */
export const CONTINUE_MS = 5000;
/** A held-over turn is joined only when the next turn closes within this long of it. */
export const HOLD_MAX_MS = 60_000;

export interface Read {
  text: string;
  /** The text is the last turn's and this one's together. */
  joined: boolean;
  /**
   * The longest pause the candidate took inside what is read: inside each part, and between the
   * parts of a joined text (wave 8, decision 6).
   */
  pauseMs: number;
}

export interface TurnJoin {
  /** The text the model reads for this turn. `droppedReply`: the reply to the last turn was not said. */
  read(turn: ClosedTurn, text: string, droppedReply: boolean): Read;
  /** The policy decided `turn`, reading `read`. */
  decided(turn: ClosedTurn, read: Read): void;
  /** `turn` was not decided (its call was stopped): the next turn is read with its own words `own`. */
  owe(turn: ClosedTurn, own: string): void;
}

export function createTurnJoin(): TurnJoin {
  let last: { text: string; closedMs: number; lastVoiceMs: number; typed: boolean; pauseMs: number; owed: boolean } | null = null;
  return {
    read(turn, text, droppedReply) {
      const prev = last;
      const own = turn.longestPauseMs ?? 0;
      const alone: Read = { text, joined: false, pauseMs: own };
      if (!prev) return alone;
      if (prev.owed) {
        if (turn.closedMs - prev.closedMs > HOLD_MAX_MS) return alone;
        return { text: `${prev.text} ${text}`, joined: true, pauseMs: Math.max(prev.pauseMs, own) };
      }
      if (prev.typed || turn.typed || turn.startMs - prev.closedMs > CONTINUE_MS) return alone;
      if (!cutOff(prev.text) && !droppedReply) return alone;
      const gap = Math.max(0, turn.startMs - prev.lastVoiceMs);
      return { text: `${prev.text} ${text}`, joined: true, pauseMs: Math.max(prev.pauseMs, gap, own) };
    },
    decided(turn, read) {
      last = { text: read.text, closedMs: turn.closedMs, lastVoiceMs: turn.lastVoiceMs, typed: turn.typed, pauseMs: read.pauseMs, owed: false };
    },
    owe(turn, own) {
      last = { text: own, closedMs: turn.closedMs, lastVoiceMs: turn.lastVoiceMs, typed: turn.typed, pauseMs: turn.longestPauseMs ?? 0, owed: true };
    },
  };
}

/**
 * The transcript for a continued turn: the model reads the joined text as the turn, so the
 * candidate lines it already holds are not listed again before it.
 */
export function withoutJoinedParts(turns: Turn[], read: string, text: string): Turn[] {
  if (read === text) return turns;
  let end = turns.length;
  while (end > 0) {
    const last = turns[end - 1];
    if (!last || !(last.who === 'you' && read.includes(last.text))) break;
    end -= 1;
  }
  return turns.slice(0, end);
}
