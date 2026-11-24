// Small deterministic readings of the turn's text that the policy itself needs: filler-only turns,
// frustration, plan words (for askApproachFirst), a done with a trailing intent, and the shape of
// a brain reply (agreement words, sentences, words). No model, no src/ai import.

import { FILLER_WORDS } from '@/contracts';

/** Lower-case words of the text (letters, digits and apostrophes), at most the first 2000 characters. */
export function words(text: string): string[] {
  return text.slice(0, 2000).toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? [];
}

/** "um", "uh ah", "Hmm..." and nothing else (an empty text too): never reaches the interviewer. */
export function isFillerOnly(text: string): boolean {
  return words(text).every((w) => FILLER_WORDS.includes(w));
}

/** Compares two lines the way a listener would: case, punctuation and spacing do not matter. */
export function normalise(text: string): string {
  return words(text).join(' ');
}

const FRUSTRATION = [
  /\bso frustrat/i, /\bthis is (so )?(frustrating|annoying|stupid|hard)\b/i, /\bi give up\b/i, /\bi hate (this|it)\b/i,
  /\bugh+\b/i, /\bf+u+c+k/i, /\bsh[i1]t\b/i, /\bdamn\b/i, /\bcrap\b/i,
];

/** Frustration in what they said ("this is so frustrating", "I give up", a swear word). */
export function frustrated(text: string): boolean {
  return FRUSTRATION.some((re) => re.test(text));
}

// Words that describe a plan, not one line of it: "dp[0] is 0" is a detail, "dynamic programming" is a plan.
const PLAN = [
  /\bapproach\b/i, /\balgorithm\b/i, /\b(my|the) idea\b/i, /\bthe plan\b/i, /\bmy plan\b/i, /\bdynamic programming\b/i,
  /\b(i will|i'll|i'm going to|we can|we could|i can|let's) use\b/i, /\bgreedy\b/i, /\brecurs(ion|ive|ively)\b/i,
  /\bmemoi[sz]/i, /\bbrute[\s-]?force\b/i, /\bsliding window\b/i, /\btwo pointers?\b/i, /\bhash ?(map|set|table)\b/i,
  /\bbinary search\b/i, /\b(bfs|dfs)\b/i, /\b(breadth|depth)[\s-]first\b/i, /\bbottom[\s-]up\b/i, /\btop[\s-]down\b/i,
];

/** The text talks about how to solve the problem (any plan word, or an approach name from the notes). */
export function approachCue(text: string, names: readonly string[] = []): boolean {
  if (PLAN.some((re) => re.test(text))) return true;
  const lower = text.toLowerCase();
  return names.some((name) => name.trim().length > 3 && lower.includes(name.trim().toLowerCase()));
}

const TRAILING_INTENT = [
  /\blet me (run|test|check|try)\b/i, /\bbefore that\b/i, /\b(i'll|i will|i want to|i'm going to) (run|test|check|try)\b/i,
  /\b(run|test) it first\b/i, /\bwait\b/i, /\bhold on\b/i, /\bone (more )?(second|sec|moment)\b/i,
];

/**
 * "I think I finished ... let me run first": a done phrase followed by something they will do first
 * is not a submission (the done veto). Only what comes AFTER the last done word counts.
 */
export function trailingIntent(text: string): boolean {
  const lower = text.toLowerCase();
  const done = /\b(done|finished|finish|complete|completed)\b/g;
  let last = -1;
  for (let m = done.exec(lower); m !== null; m = done.exec(lower)) last = m.index + m[0].length;
  const tail = last < 0 ? lower : lower.slice(last);
  return TRAILING_INTENT.some((re) => re.test(tail));
}

/** Words that agree with the candidate; banned when what they said differs from the facts. */
export const AGREEMENT = /\b(yes|yeah|yep|right|correct|exactly|sure|good)\b/i;

export function agrees(text: string): boolean {
  return AGREEMENT.test(text);
}

/** Spoken sentences: split at . ? ! followed by a space or the end (dp[i], 20,000 and O(n) stay whole). */
export function sentenceCount(text: string): number {
  return text.split(/[.?!]+(?:\s|$)/).filter((part) => part.trim() !== '').length;
}

export function wordCount(text: string): number {
  return text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
}

/** "I will add a check", "I'll fix": the interviewer speaking as if it wrote the code. */
export function roleConfusion(text: string): boolean {
  return /\bI(?:'ll| will| am going to|'m going to) (?:add|fix|change|write|implement|code)\b/i.test(text);
}
