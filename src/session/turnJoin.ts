// Which turns continue the one before them (split out of turnFlow.ts). A spoken turn that starts
// soon after the last one closed is read together with it when that one stopped mid-sentence
// (wave 6, decision 1) or the reply to it was not said because the candidate went on talking (a
// reply dropped before it started, wave 6 decision 4, or talked into, wave 7 decision 3). The
// transcript keeps each part as it was said; the policy and the brain read the joined text.

import type { Turn } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import type { ClosedTurn } from './turns';

/** A continuation must start this soon after the last turn closed. */
export const CONTINUE_MS = 5000;

export interface Read {
  text: string;
  /** The text is the last turn's and this one's together. */
  joined: boolean;
}

export interface TurnJoin {
  /**
   * The text the policy reads for this turn. `droppedReply`: the reply to the last turn was not
   * said. `goOnEndMs`: when the last "Go on." ended; after a "Go on." for the last turn, the
   * continuation window counts from its end (the candidate was invited to go on then).
   */
  read(turn: ClosedTurn, text: string, droppedReply: boolean, goOnEndMs?: number | null): Read;
  /** The policy decided `turn`, reading `text`. */
  decided(turn: ClosedTurn, text: string): void;
  /** The last turn is not one to continue (English help went in between). */
  forget(): void;
}

export function createTurnJoin(): TurnJoin {
  let last: { text: string; closedMs: number; typed: boolean } | null = null;
  return {
    read(turn, text, droppedReply, goOnEndMs = null) {
      const prev = last;
      if (!prev) return { text, joined: false };
      const from = goOnEndMs !== null && goOnEndMs > prev.closedMs ? goOnEndMs : prev.closedMs;
      if (prev.typed || turn.typed || turn.startMs - from > CONTINUE_MS) return { text, joined: false };
      return cutOff(prev.text) || droppedReply ? { text: `${prev.text} ${text}`, joined: true } : { text, joined: false };
    },
    decided(turn, text) {
      last = { text, closedMs: turn.closedMs, typed: turn.typed };
    },
    forget() {
      last = null;
    },
  };
}

/**
 * The recent lines for a continued turn (lead, conversation request 3): the brain reads the joined
 * text as the turn, so the candidate lines it already holds are not listed again before it.
 */
export function withoutJoinedParts(turns: Turn[], read: string, text: string): Turn[] {
  if (read === text) return turns;
  while (turns.length > 0 && turns[turns.length - 1]?.who === 'you' && read.includes(turns[turns.length - 1]?.text ?? '')) turns.pop();
  return turns;
}
