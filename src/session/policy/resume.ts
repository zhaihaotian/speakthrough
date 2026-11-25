// A hold is not the rest of an explanation (wave 8, decision 3). When the reply to a turn was
// dropped because the candidate went on talking, the controller hands over the two parts joined
// ("… amount plus one hmm let me think about it"). If the new part only holds the floor, the turn is
// the earlier part alone: the dropped reply, never heard, is said now (the controller plays it after
// the quiet), with the question it asked open again. Never "Okay, go on." into the thinking.
// A hold on its own (a turn the controller did not join) is the whole turn: the floor stays quiet,
// as the candidate asked, and the question goes back to pending so their next words answer it. It
// is not said again there: without headphones a line heard to its end can be reported dropped when
// the candidate starts within 300 ms, and then it would be said twice (review M1).

import type { CandidateTurn } from '@/contracts';
import { holdsFloor } from './cues';
import { markActivity, setPending } from './state';
import type { State } from './state';
import { marks, setMark } from './spoken';
import { say } from './turn';
import type { Turn } from './turn';
import type { DroppedReply } from './v3state';

/** The part of `text` after `before` (the controller joins the parts with a space), or null. */
function continuation(text: string, before: string): string | null {
  const head = before.trim();
  const all = text.trim();
  if (head === '' || all.length <= head.length || !all.startsWith(head)) return null;
  return all.slice(head.length).trim();
}

export interface HeldTurn {
  dropped: DroppedReply;
  /** The turn is the dropped reply's turn plus a hold (said again), not a hold alone (kept quiet). */
  joined: boolean;
}

/** The dropped reply this turn takes back: its turn's text plus a hold, or a hold alone. Pure. */
export function heldAfterDrop(s: State, turn: CandidateTurn): HeldTurn | null {
  const dropped = s.v3.droppedReply ?? null;
  if (dropped === null || dropped.entry.line === null || dropped.entry.turnText === undefined) return null;
  const rest = continuation(turn.text, dropped.entry.turnText);
  if (rest !== null) return holdsFloor(rest) ? { dropped, joined: true } : null;
  return holdsFloor(turn.text) ? { dropped, joined: false } : null;
}

/**
 * Takes the dropped reply back: its question open again and the marks the drop undid set again.
 * Joined to its turn, the line is said now; after a hold alone the floor stays quiet.
 */
export function takeDroppedBack(s: State, t: Turn, held: HeldTurn): void {
  const e = held.dropped.entry;
  const line = e.line as string;
  markActivity(s, t.at);
  s.v3.cutOff = null;
  if (held.joined) say(s, t, e.move, line, 'none');
  if (held.dropped.pending !== null) setPending(s, held.dropped.pending, t.at);
  if (!held.joined) {
    // Taken as heard, as the candidate's hold suggests: their next words answer it.
    if (held.dropped.pending !== null) {
      s.v3.pendingLine = line;
      s.v3.pendingPlayedAt = t.heard;
    }
    s.v3.lastSpokenLine = line;
  }
  // What the line started and the drop undid is started again: it is said now, or was heard after all.
  const now = marks(s);
  for (const c of e.started ?? []) if (now[c.key] === c.before) setMark(s, c.key, c.after);
  if (e.approachFirst) {
    s.approachAsked = true;
    s.v3.approachFirstDue = false;
  }
  s.v3.owedReply = false;
  s.v3.dropped = (s.v3.dropped ?? []).filter((l) => l !== line);
}
