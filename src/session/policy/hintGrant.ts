// Second replay of a real interview (wave 12): the P3 grant gave hints nobody asked for. A reply the
// AI layer removed as "names a technique first" counted as the model wanting a hint, so "Is it
// correct?" got hint 2 and a complexity answer got hint 4 ("Have you thought about two pointers?")
// two turns after the candidate had described two pointers themselves. A hint is now granted only
// on a turn that asks for help or says they are stuck, never on an idea to check, a complexity, a
// plan or an answer, and never on the ladder once the approach they stated is the optimal one.

import type { BrainVerdict, CandidateTurn, UtteranceCategory } from '@/contracts';
import { asksHint } from './flow';
import type { State } from './state';

/** Turns that are never a request for help, by layer 1's reading or the model's. */
const NOT_HELP: readonly UtteranceCategory[] = ['checkIdea', 'complexity', 'approach', 'answer'];

/** "How do I find…?", "could you help me", "I'm stuck", "I don't know how to…", "where do I start?". */
const HELP_ASK = new RegExp([
  String.raw`\bhow (?:do|can|could|should|would) (?:i|we) (?:solve|do|approach|start|begin|find|get|make|handle|fix|go about|figure|deal with|avoid|speed|improve|optimi[sz]e)\b`,
  String.raw`\b(?:can|could|would) you (?:please )?help\b`, String.raw`\bhelp me\b`, String.raw`\bany (?:more )?help\b`,
  String.raw`\bi(?:'m| am) (?:still |a bit |kind of |really |totally )?stuck\b`,
  String.raw`\bi (?:really )?(?:don'?t|do not) (?:really )?(?:know|see) (?:how|what to do|where to (?:start|begin)|what to try)\b`,
  String.raw`\bno idea (?:how|what)\b`, String.raw`\bwhere (?:do|should|can) i (?:start|begin)\b`, String.raw`\bwhat should i (?:do|try)\b`,
].join('|'), 'i');

/** The turn asks for help in words (a hint request included). */
export function helpInWords(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return asksHint(plain) || HELP_ASK.test(plain);
}

/**
 * Whether a hint the model wants may be granted on this turn (P3). The follow-up's own hint has its
 * own allowance, so the optimal approach does not block it there.
 */
export function hintMayBeGranted(s: State, v: BrainVerdict, turn: CandidateTurn): boolean {
  if (s.phase !== 'followUp' && s.approach?.quality === 'optimal') return false;
  if (helpInWords(turn.text)) return true;
  const kinds = [turn.info?.category, v.kind].filter((k): k is UtteranceCategory => typeof k === 'string');
  if (kinds.some((k) => NOT_HELP.includes(k))) return false;
  const also = Array.isArray(v.also) ? v.also : [];
  return kinds.includes('stuck') || also.includes('stuck');
}
