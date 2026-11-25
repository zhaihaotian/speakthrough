// One dispatch = one Turn: the decision being built for the event in hand. Rules call these helpers
// instead of touching the Decision directly, so "the interviewer speaks at most once per event" and
// "the last line is remembered" hold everywhere.

import type { CheckItem, CheckState, Decision, InterviewerMove, PendingAsk, PolicyEffect } from '@/contracts';
import { setPending } from './state';
import type { State } from './state';

export interface Turn {
  /** Event time (when it was dispatched), never earlier than the previous event's. */
  at: number;
  /**
   * When the candidate did this. For an utterance it is `heardAt`, the moment they finished saying
   * it, which can be well before `at`: utterances wait for the classifier and for the interviewer
   * to stop talking. Every "was this a reply to that question?" decision uses this, never `at`.
   */
  heard: number;
  out: Decision;
  /** The line answers an open question: it does not open another owed window (wave 8 review M2). */
  answersOpen?: boolean;
}

export function emptyDecision(): Decision {
  return {
    move: 'silent', say: null, rephrase: 'none', effects: [], checks: [], tag: null, note: null,
    askChip: false, hintLevel: null, followUp: null, replayRate: null,
  };
}

export function newTurn(at: number, heard: number = at): Turn {
  return { at, heard, out: emptyDecision() };
}

/** True once this turn already carries a move; later rules must not add a second one. */
export function spoke(t: Turn): boolean {
  return t.out.move !== 'silent';
}

/** The interviewer says a canonical line. */
export function say(s: State, t: Turn, move: InterviewerMove, text: string, rephrase: Decision['rephrase'] = 'reply'): void {
  t.out.move = move;
  t.out.say = text;
  t.out.rephrase = rephrase;
  s.lastSay = text;
  s.lastMove = move;
  s.lastLineAt = t.at;
}

/** Says a line that waits for an answer. */
export function ask(
  s: State, t: Turn, move: InterviewerMove, text: string, pending: PendingAsk, rephrase: Decision['rephrase'] = 'reply',
): void {
  say(s, t, move, text, rephrase);
  setPending(s, pending, t.at);
}

/**
 * A move whose words the controller produces: an answer to a question, or a replay. A replay
 * leaves the last line as it was; an answer is a new line, so the one before it is no longer "last".
 */
export function act(s: State, t: Turn, move: InterviewerMove): void {
  t.out.move = move;
  t.out.say = null;
  t.out.rephrase = 'none';
  s.lastLineAt = t.at;
  if (move !== 'repeat') {
    s.lastSay = null;
    s.lastMove = move;
  }
}

export function effect(t: Turn, e: PolicyEffect): void {
  if (!t.out.effects.includes(e)) t.out.effects.push(e);
}

/** Writes a checklist item and reports it on this turn (the last write per item wins). */
export function check(s: State, t: Turn, item: CheckItem, state: CheckState): void {
  s.checklist[item] = state;
  const i = t.out.checks.findIndex((c) => c.item === item);
  const entry = { item, state: { ...state } };
  if (i >= 0) t.out.checks[i] = entry;
  else t.out.checks.push(entry);
}

/**
 * True when the line is not the one the interviewer said last: never the same question twice in a
 * row. v0.3: nor the line heard last (a dropped line puts `lastSay` back to an older one, while the
 * candidate still heard this one last; the engine's repeat rule looks at both).
 */
export function isFresh(s: State, text: string): boolean {
  return s.lastSay !== text && !(s.v3.on && s.v3.lastSpokenLine === text);
}
