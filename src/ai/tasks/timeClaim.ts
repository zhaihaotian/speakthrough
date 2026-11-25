// Wave 10, third pass: the clock is the supervisor's. A reply that says the time is up (or nearly
// up) while the brief says otherwise is refused (seen on the device run: "We are out of time, so
// let's wrap up" with many minutes left; it has no number, so the number guard missed it).

/** "nearly up": allowed with at most this many seconds left. */
export const NEARLY_UP_SEC = 300;
/** "up": allowed with at most this many seconds left. */
export const TIME_UP_SEC = 60;

export const TIME_CLAIM_NOTE = 'says the time is up when it is not';

const NEARLY_UP = /\b(?:running|run(?:ning)? low|almost|nearly|about to run) out of time\b|\btime is (?:almost|nearly|running) (?:up|out)\b|\b(?:almost|nearly) no time left\b|\brunning short (?:on|of) time\b/i;
const UP = /\bout of time\b|\btime(?: is|'s) up\b|\bno (?:more )?time left\b|\bthat'?s all the time we have\b|\b(?:we|we'll|we will) (?:have|need) to stop here\b|\bwe (?:must|should) stop here\b/i;

/** Why `say` must not be spoken because of what it says about the clock, or null. */
export function timeClaimProblem(say: string, secLeft: number | null): string | null {
  // Check "nearly" first: "running out of time" also holds "out of time".
  if (NEARLY_UP.test(say)) return secLeft !== null && secLeft <= NEARLY_UP_SEC ? null : TIME_CLAIM_NOTE;
  if (UP.test(say)) return secLeft !== null && secLeft <= TIME_UP_SEC ? null : TIME_CLAIM_NOTE;
  return null;
}
