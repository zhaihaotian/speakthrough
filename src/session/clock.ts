// Pure time helpers for the interviewer policy (SPEC 4.6). Everything is in seconds since the
// interview started; nothing here reads a real clock.

/** Seconds left, never negative; null when the session is untimed (practice mode). */
export function secondsLeft(totalSec: number | null, at: number): number | null {
  if (totalSec === null) return null;
  return Math.max(0, totalSec - Math.max(0, at));
}

export function isTimeUp(totalSec: number | null, at: number): boolean {
  return totalSec !== null && at >= totalSec;
}

export function isHalfGone(totalSec: number | null, at: number): boolean {
  return totalSec !== null && at >= totalSec / 2;
}

export interface Checkpoints {
  /** Seconds left at which "let's get something working first" is said, if they are not coding yet. */
  scopeCutAt: number | null;
  /** Seconds left at which the time warning is given; from then on follow-ups are verbal-only. */
  warnAt: number | null;
}

/**
 * Turns the configured list (normally [900, 600]) into the two checkpoints the policy uses.
 * The list comes from Remote Config, so it is cleaned first: values that are not positive numbers,
 * or that are not inside the interview at all, are dropped. The largest one left is the scope-cut
 * checkpoint and the smallest is the warning; a single value is only a warning.
 */
export function checkpoints(warnAtSecLeft: readonly number[], totalSec: number | null): Checkpoints {
  if (totalSec === null) return { scopeCutAt: null, warnAt: null };
  const usable = [...new Set(warnAtSecLeft)]
    .filter((v) => Number.isFinite(v) && v > 0 && v < totalSec)
    .sort((a, b) => b - a);
  const first = usable[0];
  const last = usable[usable.length - 1];
  if (first === undefined || last === undefined) return { scopeCutAt: null, warnAt: null };
  if (usable.length === 1) return { scopeCutAt: null, warnAt: first };
  return { scopeCutAt: first, warnAt: last };
}

/**
 * How an interviewer says an amount of time: "about 10 minutes", "about 20 minutes".
 * Above twelve minutes it rounds to the nearest five, because nobody says "about 22 minutes".
 */
export function aboutMinutes(sec: number): string {
  const s = Math.max(0, sec);
  if (s < 45) return 'less than a minute';
  const minutes = s / 60;
  if (minutes < 1.5) return 'about a minute';
  if (minutes < 12.5) return `about ${Math.round(minutes)} minutes`;
  return `about ${Math.round(minutes / 5) * 5} minutes`;
}

/** The interview length for the opening line: 2700 → "45 minutes". */
export function lengthSpoken(totalSec: number): string {
  const minutes = Math.max(1, Math.round(totalSec / 60));
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
