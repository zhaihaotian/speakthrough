// The hint ladder (SPEC 4.5) and the stuck rule (SPEC 4.3): a check-in first, hints one rung at a time.

import { checkInLine, hintOnTrackLine, noMoreHintsLine, speakable } from '../lines';
import { quietFor, setPending } from './state';
import type { State } from './state';
import { ask, say } from './turn';
import type { Turn } from './turn';

function rungText(s: State, level: number): string | null {
  const ladder = s.problem.hidden.hints;
  if (level === 1) return hintOnTrackLine();
  if (level === 2) return speakable(ladder?.leading);
  if (level === 3) return speakable(ladder?.narrower);
  if (level === 4) return speakable(ladder?.technique);
  if (level === 5) return speakable(ladder?.keyStep);
  return null;
}

/** The next rung above the highest one used, or null when the ladder is used up. */
export function nextHint(s: State): { level: number; text: string } | null {
  // "You're on the right track" is only true when they are: otherwise the ladder starts at rung 2.
  const onTrack = s.approach?.quality === 'optimal';
  for (let level = Math.max(s.hintLevel + 1, onTrack ? 1 : 2); level <= s.cfg.maxHintLevel; level += 1) {
    const text = rungText(s, level);
    if (text !== null) return { level, text };
  }
  return null;
}

export function giveHint(s: State, t: Turn): void {
  if (s.pending === 'checkIn') setPending(s, null, t.at);
  const hint = nextHint(s);
  if (!hint) {
    // Say once that there is nothing more to give; repeating it would only be noise.
    if (!s.hintsExhaustedSaid) {
      s.hintsExhaustedSaid = true;
      say(s, t, 'ack', noMoreHintsLine());
    }
    return;
  }
  s.hintLevel = hint.level;
  s.checklist.hintsUsed += 1;
  say(s, t, 'hint', hint.text, 'hint');
  t.out.hintLevel = hint.level;
}

/**
 * No utterance, edit or run for `stuckAfterSec` while discussing or coding. First a check-in (not a
 * hint); if that goes unanswered for as long again, a hint anyway. Then the interviewer waits: a
 * candidate who has left the room should not burn the whole ladder.
 */
export function stuckTick(s: State, t: Turn): void {
  if (s.phase !== 'discussing' && s.phase !== 'coding') return;
  const silentFor = t.at - s.lastActivityAt;
  if (silentFor >= s.cfg.stuckAfterSec) {
    s.checklist.stuckSec += silentFor - s.stuck.counted;
    s.stuck.counted = silentFor;
  }
  // The interviewer's own line restarts the wait: they just said something, give it time to land.
  if (quietFor(s, t.at) < s.cfg.stuckAfterSec) return;
  if (!s.stuck.checkedIn) {
    s.stuck.checkedIn = true;
    if (s.lastMove === 'checkIn') {
      // The last thing said was already a check-in that got no reply. Asking it again would be
      // the same question twice in a row.
      s.stuck.hinted = true;
      giveHint(s, t);
      return;
    }
    ask(s, t, 'checkIn', checkInLine(), 'checkIn');
    return;
  }
  if (!s.stuck.hinted) {
    s.stuck.hinted = true;
    giveHint(s, t);
  }
}
