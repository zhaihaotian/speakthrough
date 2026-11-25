// v0.3: the turn assembler's types (split out of turns.ts to keep it short).

import type { HearingAttempt } from './hearing';

export interface ClosedTurn {
  lineId: string;
  /** Segments + the interim at the close; for a typed turn, what was typed (never joined to speech). */
  draft: string;
  typed: boolean;
  closedBy: 'silence' | 'ask' | 'typed' | 'cap';
  /** Injected-clock ms: the first voiced moment (typed: when sent). */
  startMs: number;
  /** Injected-clock ms: the last voiced moment (typed: when sent). */
  lastVoiceMs: number;
  closedMs: number;
  /** The speculative hearing attempt still matching this audio, if any. */
  attempt: HearingAttempt | null;
  /** When the last speculative attempt of this turn started (for what is left of the deadline). */
  lastSpecStartMs: number | null;
  /** No audio to hear (typed from scratch). */
  noAudio: boolean;
  /**
   * Typed text closed this spoken turn (wave 5, decision 5): its draft stands as it is, with no
   * hearing and no brain, and it must not delay the typed turn behind it.
   */
  byTyping?: true;
  /** The longest pause inside the turn, once it had words (wave 8, decision 6). Absent = 0. */
  longestPauseMs?: number;
}

export interface TurnHooks {
  /** `openedMs`: when the turn began (its first voice), which can be before its first word. */
  opened(lineId: string, openedMs: number): void;
  closed(turn: ClosedTurn): void;
}

export interface Turns {
  listen(): void;
  readonly isOpen: boolean;
  /** True once the open turn has at least one word (a turn the VAD opened on a noise has none). */
  readonly hasWords: boolean;
  /** Milliseconds since the candidate last made a sound or a word changed. */
  quietMs(): number;
  /** Text from the message box: joins the open turn and closes it, or is a turn of its own. */
  typed(text: string): void;
  /** Ask / Ctrl+Enter: closes the open turn at once. False when no turn is open. */
  ask(): boolean;
  /** Chinese hold key down / up: the close timers of an open turn pause. */
  holdBegin(): void;
  holdEnd(): void;
  /** The interview is ending: a last final from stop() is kept as a plain line when `keep`. */
  closing(keep: boolean): void;
  dispose(): void;
}
