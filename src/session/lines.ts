// The interviewer's fixed lines: the facts the session says itself (the opening with the problem,
// time warnings) and the hint rung that is the same for every problem. Everything else the
// interviewer says is the model's own words.

import { aboutMinutes, lengthSpoken } from './clock';

function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  return /[.?!]["')\]]?$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export function openingLine(problemSpoken: string, totalSec: number | null): string {
  const length = totalSec === null ? '' : ` We have ${lengthSpoken(totalSec)}.`;
  const spoken = sentence(problemSpoken);
  // A pasted problem may come without a spoken version; the statement is on screen either way.
  const problem = spoken === '' ? 'The problem is on your screen.' : `Here's the problem: ${spoken}`;
  return `Hi, thanks for joining.${length} ${problem} Feel free to ask questions, and think out loud as you go.`;
}

/** Rung 1 of the hint ladder; rungs 2–5 come from the problem's hidden notes. */
export function hintOnTrackLine(): string {
  return "You're on the right track.";
}

/** System line for the transcript: the hidden tests always run in the browser. */
export function doneNote(): string {
  return "I'm done · hidden tests ran silently in your browser";
}

export function timeWarningLine(secLeft: number): string {
  return `We have ${aboutMinutes(secLeft)} left.`;
}
