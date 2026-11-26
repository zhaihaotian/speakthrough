// Wave 9 lines (the owner's spoken retest): questions about the flow of the interview, the follow-up
// that listens, a run that passes, and "what do you mean?" that never gets the same sentence back.

import type { FollowUp, InterviewerMove } from '@/contracts';
import { speakable } from '../lines';

/** "Do you have another problem?" before the code was submitted (decision 3). */
export const NOT_YET = 'Not yet. When you\'re happy with this one, say "I\'m done" and I\'ll check it.';

/** The first passing run of this code, with no "I'm done" after it (decision 5). */
export const PASS_NOTICED = 'That passes the examples. When you\'re happy with it, say "I\'m done" and I\'ll check it against my tests.';

/** "It works", "I think that's it" while coding, before any run of this code passed (decision 5). */
export const WORKS_SHORT = 'Okay. When you\'re happy with it, say "I\'m done" and I\'ll check it.';

/** "What do you mean?" after the "simplest reading" line (decision 3). */
export const UP_TO_YOU_MEANT = "The problem statement doesn't say, so it's your call. Tell me what you'll assume and carry on.";

/** The "simplest reading" answer to a question the notes do not cover (written by the session). */
export const SIMPLEST_READING = /\bsimplest reading\b/i;

/**
 * Fourth replay of wave 12: the next follow-up was offered while the candidate kept the floor; the
 * turn that carries it leads in with these (the session adds the question). "Did we finish?": not quite.
 */
export const CARRY_FOLLOW_UP = 'Okay, one more question.';
export const NOT_QUITE_FOLLOW_UP = 'Not quite, one more question.';
/** A turn carries the follow-up once it has waited this long, owed a reply or not. */
export const FOLLOW_UP_CARRY_SEC = 8;

/** The brief's level for the follow-up hint (wave 10b): a follow-up allows one hint of its own. */
export const FOLLOW_UP_HINT_LEVEL = 1;

/** After a hold on a follow-up and 45 s of quiet: one check-in (decision 4). */
export const FOLLOW_UP_CHECK_IN = 'Take your time. Would a hint help?';

/**
 * "What do you mean?" about a line with no plainer wording of an open question: a short paraphrase
 * built from the line's move, never the line again (decision 3).
 */
const PARAPHRASE: Partial<Record<InterviewerMove, string>> = {
  answer: 'I mean: that is my answer to your question. Ask me again about any part that is unclear.',
  goAhead: 'I mean: you can start writing the code now.',
  hint: "I mean it as a hint. Think about how that idea fits into your solution.",
  followUp: "I'm asking how your solution would change for that. You don't have to code it.",
  ackFollowUp: "I mean: your answer covers it, so we can move on.",
  answerCode: 'I mean: I was describing that line of your code.',
  timeAnswer: "I mean: that's how much time we have left.",
  timeWarning: "I mean: that's how much time we have left.",
  opening: "I mean: read the problem on the screen, and tell me how you'd solve it.",
};

export const PARAPHRASE_DEFAULT = [
  'I mean: carry on with what you were doing, and talk me through it.',
  "I mean: keep going, and tell me what you're thinking as you go.",
] as const;

export function paraphraseFor(move: InterviewerMove | null): string | null {
  return move === null ? null : (PARAPHRASE[move] ?? null);
}

const KIND_HINT: Partial<Record<FollowUp['kind'], string>> = {
  testing: 'Think about the smallest inputs, the impossible ones, and the ones where a shortcut gives the wrong answer.',
  complexity: 'Think about how many times each step of your solution runs as the input grows.',
  edge: 'Think about the smallest and the most extreme inputs, and what your code does with each.',
};
const ANY_HINT = 'Start from your solution and think about which step this question changes.';

/**
 * The hint for a follow-up (decision 4): its own hint when the problem data has one, else one
 * sentence that says what changes, built from the follow-up's own words.
 */
export function followUpHintLine(f: FollowUp | undefined): string {
  if (!f) return ANY_HINT;
  const own = (f as FollowUp & { hint?: unknown }).hint;
  if (typeof own === 'string' && own.trim() !== '') return speakable(own, 200) ?? own.trim();
  const ask = f.ask.trim().replace(/\s+/g, ' ');
  const instead = /(?:how would you|how do you|how could you|how can you|can you)\s+(.+?),?\s+instead of\s+(.+?)\s*\?\s*$/i.exec(ask);
  if (instead) return `Think about what changes in your solution when you ${instead[1]} instead of ${instead[2]}.`;
  const suppose = /^(?:suppose|imagine|say|assume)\s+(.+?)\.\s/i.exec(ask);
  if (suppose) return `Think about which step of your solution stops working if ${suppose[1]}.`;
  const whatIf = /^what if\s+(.+?)\s*\?\s*$/i.exec(ask);
  if (whatIf) return `Think about which work your solution would repeat if ${whatIf[1]}.`;
  const change = /^what would you change to\s+(.+?)\s*\?\s*$/i.exec(ask);
  if (change) return `Think about what your solution would have to remember to ${change[1]}.`;
  return KIND_HINT[f.kind] ?? ANY_HINT;
}
