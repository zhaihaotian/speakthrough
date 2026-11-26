// Wave 10b: `Decision.unansweredWhy`, why no model words were used, as a plain phrase the model can
// act on next attempt. The internal guard reasons (debug strings) stay as they are; this is the one
// place that maps them to phrases: the policy's guards, and the ai layer's content guard notes.

import type { GuardReason } from './brainGuards';

export const NO_ANSWER = 'no answer came';
export const SAID_NOTHING = 'said nothing although a reply is owed';

/**
 * Wave 12, decision P3: the model wanted to give a hint where none was allowed. The turn is asked
 * again, and that attempt's brief allows the next rung (`level`; null = the follow-up's own hint).
 */
export function hintComingWhy(level: number | null): string {
  const rung = level === null ? 'the follow-up\'s hint' : `hint level ${level}`;
  return `a hint is allowed now: the brief gives ${rung}; say it in your own words`;
}

/** P3 with the ladder used up: no hint is left. */
export const NO_HINT_LEFT = 'no hint is left: ask what they have tried so far instead';

/** Every policy guard reason (`guardReason`) as an instruction-like phrase. */
export const GUARD_WHY: Record<GuardReason, string> = {
  'may not speak': 'speaks although nothing was asked and the candidate is thinking aloud',
  'turn cut off mid-sentence': 'reacts to a sentence that was cut off; at most a short "go on"',
  'tests already ran': 'tells them to run the tests, which already ran on this code',
  'quizzes a crash the edit removed': 'asks about a crash their latest edit may have removed',
  'says wrong': 'says "wrong"',
  'asks for the fix they stated': 'asks again for what the candidate already gave (the fix they stated)',
  'role confusion': 'speaks as the candidate',
  'syntax error not named': 'does not name the syntax error and its line',
  'agrees with a value that differs': 'agrees with a value that differs from the expected one',
  'hint not allowed': 'gives a hint that is not allowed here',
  'complexity covered': 'asks again for what the candidate already gave (the complexity)',
  'complexity asked twice': 'asks about the complexity again; it waits until the code works',
  'go-ahead without a time claim': 'lets them move on to the code before they stated the time complexity',
  'go-ahead out of place': 'tells them to go ahead although there is nothing to code now',
  'go-ahead that asks the complexity': 'labels a complexity question as a go-ahead',
  'walkthrough covered': 'asks again for what the candidate already gave (a walkthrough)',
  'edge cases covered': 'asks again for what the candidate already gave (the edge cases)',
  'yes before a no': 'says yes in front of a fact that means no',
  'repeats a recent line': 'repeats your last line',
  'repeats a recent question': 'asks a question you already asked',
  'encourage cooldown': 'encourages again too soon',
  'mandatory facts missing': 'leaves out facts the line must include',
  'too long': 'more than 2 sentences or 35 words',
  'ends the interview too early': 'says goodbye or asks for their questions before the wrap-up; the interview is not over (see Phase and "What comes next")',
  'asks a new question where none is wanted': 'asks a new question where none is wanted',
  'gives a later hint': 'the words name a later step than the allowed hint (the answer): give only the allowed hint, and none when the brief allows none',
  'optimize asked twice': 'you already asked twice whether it can be faster; they want to go on: let them (a short go-ahead or acknowledgement), or answer what they asked',
  'asks to code the brute force': 'they have a brute force: ask whether they can do better before they code; never ask them to code it',
};

/** The ai layer's content guard notes (`guardNote`), by their opening words. */
const AI_NOTES: readonly [RegExp, string][] = [
  [/^swallowed JSON/i, 'answers with something other than the reply'],
  [/^says wrong/i, 'says "wrong"'],
  [/^speaks as the candidate/i, 'speaks as the candidate'],
  [/^writes code|^contains code/i, 'writes code'],
  [/^names a technique/i, 'names a technique the candidate has not named'],
  [/^reads the notes/i, 'reads the hidden notes out'],
  [/^agrees with an answer/i, 'agrees with an answer the facts contradict'],
  [/^uses a number/i, 'uses a number that is not in the facts'],
  [/^more than one question/i, 'asks more than one question'],
  [/^more than \d+ sentences/i, 'more than 2 sentences'],
  [/^more than \d+ words/i, 'more than 35 words'],
];

/** The ai layer's guard note as a phrase; an unknown note is passed on as it is. */
export function aiNoteWhy(note: string | null | undefined): string {
  const text = typeof note === 'string' ? note.trim() : '';
  if (text === '') return 'gave no words';
  return AI_NOTES.find(([re]) => re.test(text))?.[1] ?? text;
}

/** A policy guard reason as a phrase; a reason with no phrase is passed on as it is. */
export function guardWhy(reason: string): string {
  return (GUARD_WHY as Record<string, string>)[reason] ?? reason;
}
