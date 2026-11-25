// Pure checks on interviewer lines: is a rewording safe, does a line quote the candidate's
// program, and everything the interviewer knows in its own words.

import type { PolicyEvent, Problem } from '@/contracts';

/** Asking the candidate to write the brute force: the interviewer never does (CLAUDE.md rule 10). */
const ASKS_FOR_BRUTE_FORCE = /\b(?:code|write|implement|type|start with|begin with)\b[^.?!]{0,40}\bbrute[\s-]?force\b/i;

/**
 * A rewording is only used when it is safe: not empty, not much longer than the line it replaces,
 * without the word the interviewer never says, and without a request to write the brute force.
 * Anything else falls back to the canonical line.
 */
export function acceptableRewording(text: string, canonical: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  if (t.length > canonical.length * 2 + 60) return false;
  if (/\bwrong\b/i.test(t) && !/\bwrong\b/i.test(canonical)) return false;
  if (ASKS_FOR_BRUTE_FORCE.test(t) && !ASKS_FOR_BRUTE_FORCE.test(canonical)) return false;
  return true;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * True when an interviewer line repeats text that the candidate's own program produced: the error
 * message of code that does not run. Such a line carries a piece of their code (a name, a
 * string), and code only leaves this device after every hidden test has passed.
 */
export function quotesProgramError(event: PolicyEvent, text: string): boolean {
  if (event.kind !== 'judged' || !event.result) return false;
  const said = oneLine(text);
  // What the candidate's code returned on a hidden test is about their code: device voice only.
  const got = event.result.shortestFail?.got;
  if (got && said.includes(`returns ${oneLine(got)}`)) return true;
  if (typeof event.result.error !== 'string') return false;
  return event.result.error.split('\n').map(oneLine).some((line) => line.length >= 8 && said.includes(line));
}

/** Everything the interviewer knows in its own words: the problem, its notes, the reference. */
export function interviewerWords(problem: Problem): string {
  const { hidden } = problem;
  return [
    problem.title, problem.statement, problem.spoken, problem.entry, problem.starterCode,
    ...problem.examples.flatMap((e) => [e.input, e.output, e.explain ?? '']),
    ...hidden.constraints.map((c) => c.fact), ...hidden.edgeCases.map((e) => e.label),
    ...hidden.approaches.flatMap((a) => [a.name, a.summary, a.nudge ?? '']),
    ...Object.values(hidden.hints), ...hidden.followUps.map((f) => f.ask),
    hidden.referenceSolution,
  ].join('\n');
}


/**
 * Short plain lead-ins for an answer given before; each one different. None says the candidate
 * asked twice ("Once more.", "again": that is for a request to repeat, which replays the line, wave
 * 8 decision 8). None sounds like "yes" ("Sure.", "Of course.", "Right."): a non-native listener
 * hears "Sure. Every coin value is a positive integer." as "yes, negative coins are allowed", and
 * these lines do not know the question, so they never answer it yes (wave 8b, verify M2); "Got it."
 * comes first, as "Okay." can be heard as "okay, allowed" too (review m-1). None sounds doubtful
 * ("Hmm.", verify m8).
 */
const AGAIN_LEADS = ['Got it.', 'Okay.', 'I see.', 'Good question.'];
/**
 * Lead-ins for a deflection said again: neither yes nor doubt (wave 6, decision 5; verify m8).
 * "Good question." comes last: before "What do you think?" it sounds like a set phrase (review m-2).
 */
const NEUTRAL_LEADS = ['Okay.', 'Got it.', 'I see.', 'Good question.'];

/**
 * An answer the interviewer already gave, said again: never the exact same line twice. A lead-in
 * that changes each time ("Okay. …", "Got it. …"); after the single ones, two of them.
 */
export function sayAgain(text: string, said: readonly string[], neutral = false): string {
  const before = new Set(said.map(oneLine));
  if (!before.has(oneLine(text))) return text;
  const base = neutral ? NEUTRAL_LEADS : AGAIN_LEADS;
  const leads = [...base, ...base.flatMap((a) => base.filter((b) => b !== a).map((b) => `${a} ${b}`))];
  for (const lead of leads) {
    const line = `${lead} ${text}`;
    if (!before.has(oneLine(line))) return line;
  }
  return `${leads[0] ?? ''} ${text}`.trim();
}
