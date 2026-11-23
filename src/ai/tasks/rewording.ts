// Guards shared by the two tasks that reword an interviewer line (interviewerReply, pickHint).
// The policy chose the canonical line; a model may only make it sound natural. Anything that adds
// information, changes the ask or names a technique is thrown away in favour of the canonical line.

import type { Turn } from '@/contracts';
import { countSentences, newTechniques, numbersIn, quotedLiterals, squash, words } from '../text';

const BLAME = /\b(?:wrong|incorrect|mistaken?|that's not right|not correct|you failed|bad idea)\b/i;
const BIG_O = /\bo\s*\(|\bbig o\b|\bo of [a-z0-9]\b/i;
// Rule 10 of CLAUDE.md: real interviewers never ask for the brute force to be written.
const CODE_THE_BRUTE_FORCE = /\b(?:code|write|implement|type|start with|begin with)\b[^.?!]{0,40}\bbrute[- ]force\b/i;
const CODE = /`|\bdef \w|\breturn \w+\(|==|\+=|\[[^\]]*\]\s*=|\w+\[\w+\]|\w+\(\w*\)/;

/** Runs of three words, for spotting text copied from one line into another. */
function trigrams(text: string): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i += 1) out.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
  return out;
}

/**
 * True when the reworded line repeats three or more of the candidate's words in a row that the
 * canonical line does not have. Interviewer lines are read aloud by the cloud voice; what the
 * candidate said must not travel there inside one (CLAUDE.md rule 8).
 */
function quotesCandidate(reworded: string, canonical: string, said: string): boolean {
  if (!said.trim()) return false;
  const theirs = trigrams(said);
  const allowed = trigrams(canonical);
  for (const gram of trigrams(reworded)) if (theirs.has(gram) && !allowed.has(gram)) return true;
  return false;
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, i) => value === right[i]);
}

/**
 * Why a reworded line must be rejected, or null when it is safe to say instead of `canonical`.
 * Strict on purpose: the canonical line is always acceptable, so any doubt goes its way. Even a
 * technique the candidate named themself may not be added: picking one of their ideas is a hint.
 * `said` is the candidate's last utterance, which the line may answer but not quote.
 */
export function rewordProblem(reworded: string, canonical: string, said = ''): string | null {
  const text = reworded.trim();
  if (!text) return 'empty';
  if (countSentences(text) > Math.max(1, countSentences(canonical))) return 'more sentences';
  if (text.length > canonical.length * 1.6 + 24) return 'much longer';
  // The exact inputs and numbers of a line ("abba", 100,000, 10 minutes) are its content.
  if (!sameMembers(quotedLiterals(text).map(squash), quotedLiterals(canonical).map(squash))) return 'quoted input changed';
  if (!sameMembers(numbersIn(text), numbersIn(canonical))) return 'number changed';
  if (text.includes('?') !== canonical.includes('?')) return 'question changed';
  if (CODE_THE_BRUTE_FORCE.test(text) && !CODE_THE_BRUTE_FORCE.test(canonical)) return 'asks for the brute force';
  if (newTechniques(text, canonical, true).length > 0) return 'names a technique';
  if (BIG_O.test(text) && !BIG_O.test(canonical)) return 'states a complexity';
  if (BLAME.test(text) && !BLAME.test(canonical)) return 'tells the candidate they are wrong';
  if (CODE.test(text) && !CODE.test(canonical)) return 'contains code';
  if (quotesCandidate(text, canonical, said)) return 'quotes the candidate';
  return null;
}

/** The reworded line when it passes every guard, else the canonical line. */
export function safeReword(reworded: string, canonical: string, said = ''): string {
  return rewordProblem(reworded, canonical, said) === null ? reworded.trim() : canonical;
}

/** The candidate's most recent turn, on one line; '' when they have not spoken. */
export function lastSaid(recent: readonly Turn[]): string {
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i];
    if (turn && turn.who === 'you' && turn.text.trim()) return turn.text.trim().replace(/\s+/g, ' ');
  }
  return '';
}

/** The turns before the candidate's most recent one: context that the prompt does not already quote. */
export function earlierTurns(recent: readonly Turn[]): Turn[] {
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i];
    if (turn && turn.who === 'you' && turn.text.trim()) return recent.slice(0, i);
  }
  return [...recent];
}
