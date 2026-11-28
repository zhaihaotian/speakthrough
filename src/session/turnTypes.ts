// The turn assembler's types (split out of turns.ts to keep it short).

import type { FinalText } from './liveHearing';

export interface ClosedTurn {
  lineId: string;
  /** The live caption at the close; for a typed turn, what was typed. */
  caption: string;
  typed: boolean;
  closedBy: 'silence' | 'ask' | 'typed' | 'cap';
  /** Injected-clock ms: the first voiced moment (typed: when sent). */
  startMs: number;
  /** Injected-clock ms: the last voiced moment (typed: when sent). */
  lastVoiceMs: number;
  closedMs: number;
  /** The turn's final text: the caption covering its last voice, or the close's own hearing. null when typed. */
  final: Promise<FinalText> | null;
  /** Stops the final hearing: the turn is discarded. */
  abort(): void;
  /** The longest pause inside the turn, once it had words (wave 8, decision 6). Absent = 0. */
  longestPauseMs?: number;
}

export interface TurnHooks {
  /** `openedMs`: when the turn began (its first voice), which can be before its first word. */
  opened(lineId: string, openedMs: number): void;
  closed(turn: ClosedTurn): void;
  /** A turn that never had words was let go unheard (never announced): what waited for it can go. */
  dropped(): void;
}

export interface Turns {
  listen(): void;
  readonly isOpen: boolean;
  /** True once the open turn's caption has a word that is not filler (a noise, a cough has none). */
  readonly hasWords: boolean;
  /** Milliseconds since the candidate last made a sound. */
  quietMs(): number;
  /** Typed text (the test API): closes the open spoken turn, then is a turn of its own. */
  typed(text: string): void;
  /** Ask / Ctrl+Enter: closes the open turn at once. False when no turn is open. */
  ask(): boolean;
  /** Chinese hold key down / up: the open turn's text before the hold is frozen and its close timers pause. */
  holdBegin(): void;
  holdEnd(): void;
  /** The interview is ending: an open turn's caption is kept as a plain line when `keep`. */
  closing(keep: boolean): void;
  dispose(): void;
}
