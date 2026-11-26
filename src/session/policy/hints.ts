// The hint ladder (SPEC 4.5) and the stuck rule (SPEC 4.3): a check-in first, hints one rung at a time.

import { checkInLine, hintOnTrackLine, noMoreHintsLine, speakable } from '../lines';
import { leaveFollowUpLine } from '../lines';
import { followUpHintLine } from './flowLines';
import { quietFor, setPending } from './state';
import type { State } from './state';
import { ask, say } from './turn';
import type { Turn } from './turn';

/** The problem's own rungs (levels 2 to 5) as the notes word them, also a rung too long to be said. */
export function ladderTexts(s: State): { level: number; text: string }[] {
  const ladder = s.problem.hidden.hints;
  const raw = [ladder?.leading, ladder?.narrower, ladder?.technique, ladder?.keyStep];
  return raw.flatMap((text, k) => (typeof text === 'string' && text.trim() !== '' ? [{ level: k + 2, text }] : []));
}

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

/** The hint a granted request would give now (decision P3): a ladder rung, the follow-up's hint, or null. */
export function grantableHint(s: State): { level: number | null } | null {
  if (s.phase === 'followUp') {
    const index = s.followUps.current;
    return s.pending === 'followUp' && index !== null && s.v3.followUpHinted !== index ? { level: null } : null;
  }
  if (s.phase !== 'discussing' && s.phase !== 'coding' && s.phase !== 'afterDone') return null;
  const next = nextHint(s);
  return next ? { level: next.level } : null;
}

/**
 * Wave 12, decision P3: the model asked for a hint on a turn where none was allowed, and the turn is
 * being asked again: layer 1's decision for it becomes the next rung of the ladder (or the
 * follow-up's own hint), counted as given. True when a hint was given; false when none is left (the
 * goal is then to ask what they have tried). A judge, a finish or a follow-up hand-over stays.
 */
export function grantHint(s: State, t: Turn): boolean {
  if (t.out.move === 'hint') return true;
  if (t.out.effects.some((e) => e === 'judge' || e === 'finish' || e === 'pickFollowUp')) return false;
  // A replay ("say that again") stays a replay.
  if (t.out.move === 'repeat' || t.out.replayRate !== null) return true;
  // Layer 1 left the follow-up ("I don't know"): the granted hint takes it back up.
  const left = s.phase === 'followUp' && s.followUps.current === null && t.out.move === 'ack' && t.out.say === leaveFollowUpLine();
  const index = left ? s.followUps.asked.at(-1) : undefined;
  if (left && index !== undefined && s.v3.followUpHinted !== index) {
    s.followUps.current = index;
    s.followUps.nextAt = null;
    setPending(s, 'followUp', t.at);
  }
  if (grantableHint(s) === null) return false;
  t.out.effects = t.out.effects.filter((e) => e !== 'answerQuestion');
  if (s.phase === 'followUp') {
    const index = s.followUps.current as number;
    s.v3.followUpHinted = index;
    say(s, t, 'hint', followUpHintLine(s.problem.hidden.followUps[index]), 'none');
    t.out.hintLevel = null;
    return true;
  }
  giveHint(s, t);
  return spokeHint(t);
}

/** The turn's move is a hint (read after the ladder ran). */
function spokeHint(t: Turn): boolean {
  return t.out.move === 'hint';
}
