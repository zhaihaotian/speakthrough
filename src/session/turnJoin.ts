// Which turns continue the one before them (split out of turnFlow.ts). A spoken turn that starts
// soon after the last one closed is read together with it when that one stopped mid-sentence
// (wave 6, decision 1) or the reply to it was not said because the candidate went on talking (a
// reply dropped before it started, wave 6 decision 4, or talked into, wave 7 decision 3). The
// transcript keeps each part as it was said; the policy and the brain read the joined text.
// Wave 10, decision 3: a turn the interviewer could not answer (every attempt unanswered, or the
// attempts stopped because the candidate spoke) is owed: the candidate's next turn is read with it,
// however it is closed (typed too), and English help in between keeps it. Third pass (lead): the
// hold-over carries at most ONE earlier turn (an unanswered joined turn holds over only its own new
// part), and a held-over turn older than HOLD_MAX_MS when the next turn closes is not joined.

import type { Turn } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { bareOffer } from './policy/cues';
import { GO_ON, GO_ON_SHORT } from './policy/talkLines';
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
  /** The turn before was the candidate's offer to explain ("can I explain my approach"). */
  afterOffer: boolean;
}

export interface TurnJoin {
  /**
   * The text the policy reads for this turn. `droppedReply`: the reply to the last turn was not
   * said. `goOnEndMs`: when the last "Go on." ended; after a "Go on." for the last turn, the
   * continuation window counts from its end (the candidate was invited to go on then).
   */
  read(turn: ClosedTurn, text: string, droppedReply: boolean, goOnEndMs?: number | null): Read;
  /** The policy decided `turn`, reading `read`. */
  decided(turn: ClosedTurn, read: Read): void;
  /**
   * The policy took nothing from `turn` (it was left unanswered): the next turn is read with its
   * own words `own` (never a part it was itself joined with).
   */
  owe(turn: ClosedTurn, own: string): void;
  /** The last turn is not one to continue (English help went in between); an owed turn stays. */
  forget(): void;
}

export function createTurnJoin(): TurnJoin {
  let last: { text: string; closedMs: number; lastVoiceMs: number; typed: boolean; pauseMs: number; owed: boolean } | null = null;
  return {
    read(turn, text, droppedReply, goOnEndMs = null) {
      const prev = last;
      const own = turn.longestPauseMs ?? 0;
      const alone: Read = { text, joined: false, pauseMs: own, afterOffer: prev !== null && bareOffer(prev.text) };
      if (!prev) return alone;
      if (prev.owed) {
        if (turn.closedMs - prev.closedMs > HOLD_MAX_MS) return { ...alone, afterOffer: false };
        return { text: `${prev.text} ${text}`, joined: true, pauseMs: Math.max(prev.pauseMs, own), afterOffer: false };
      }
      const from = goOnEndMs !== null && goOnEndMs > prev.closedMs ? goOnEndMs : prev.closedMs;
      if (prev.typed || turn.typed || turn.startMs - from > CONTINUE_MS) return alone;
      if (!cutOff(prev.text) && !droppedReply) return alone;
      const gap = Math.max(0, turn.startMs - prev.lastVoiceMs);
      return { text: `${prev.text} ${text}`, joined: true, pauseMs: Math.max(prev.pauseMs, gap, own), afterOffer: false };
    },
    decided(turn, read) {
      last = { text: read.text, closedMs: turn.closedMs, lastVoiceMs: turn.lastVoiceMs, typed: turn.typed, pauseMs: read.pauseMs, owed: false };
    },
    owe(turn, own) {
      last = { text: own, closedMs: turn.closedMs, lastVoiceMs: turn.lastVoiceMs, typed: turn.typed, pauseMs: turn.longestPauseMs ?? 0, owed: true };
    },
    forget() {
      if (last?.owed) return;
      last = null;
    },
  };
}

const GO_ONS: ReadonlySet<string> = new Set([...GO_ON, ...GO_ON_SHORT]);

/**
 * The recent lines for a continued turn (lead, conversation request 3): the brain reads the joined
 * text as the turn, so the candidate lines it already holds are not listed again before it. A "Go
 * on." said between the parts (wave 8: layer 1 says it to a cut-off part whatever the verdict) is
 * stepped over and kept, so the parts before it still leave the list (lead decision, wave 8).
 */
export function withoutJoinedParts(turns: Turn[], read: string, text: string): Turn[] {
  if (read === text) return turns;
  const kept: Turn[] = [];
  let end = turns.length;
  while (end > 0) {
    const last = turns[end - 1];
    if (!last) break;
    if (last.who === 'interviewer' && GO_ONS.has(last.text.trim())) kept.unshift(last);
    else if (!(last.who === 'you' && read.includes(last.text))) break;
    end -= 1;
  }
  return [...turns.slice(0, end), ...kept];
}
