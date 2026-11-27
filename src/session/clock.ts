// How the interviewer says an amount of time. Pure: seconds in, words out.

/**
 * "about 10 minutes", "about 20 minutes". Above twelve minutes it rounds to the nearest five,
 * because nobody says "about 22 minutes".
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
