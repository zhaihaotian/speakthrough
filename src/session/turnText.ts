// Pure rules about the words of one candidate turn: how it ends (and so how long the silence
// before it closes must be), filler-only turns, and the coach's gate. No clock, no I/O.

import { FILLER_WORDS } from '@/contracts';
import type { RoutingPolicy, TurnLang } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { parseLineRefs } from './codeFacts';

/** How a turn's text ends, which decides how much silence closes it (routing.floor). */
export type Ending = 'addressed' | 'complete' | 'dangling';

const FILLERS: ReadonlySet<string> = new Set(FILLER_WORDS);

/** Lowercase words, apostrophes kept ("you're"), numbers and Han characters included. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? [];
}

/** Nothing but filler words ("um", "uh ah", "hmm"), or nothing at all. */
export function isFillerOnly(text: string): boolean {
  return wordsOf(text).every((w) => FILLERS.has(w));
}

// Words that open a clause without carrying it ("okay so", "like", "wait"): skipped before a cue.
const LEAD_INS: ReadonlySet<string> = new Set([
  ...FILLER_WORDS, 'ok', 'okay', 'so', 'and', 'but', 'like', 'wait', 'oh', 'yeah', 'yes', 'well', 'sorry', 'then', 'now',
  'also', 'actually', 'right', 'alright',
]);
const QUESTION_CUES: ReadonlySet<string> = new Set([
  'what', 'how', 'why', 'when', 'where', 'which', 'who', 'can', 'could', 'should', 'would', 'will', 'do', 'does',
  'did', 'is', 'are', 'am', 'was', 'were', 'may', 'might', 'shall', "what's", "how's", "isn't", "doesn't", "can't",
]);
// A clause boundary inside unpunctuated speech.
const CLAUSE_WORDS: ReadonlySet<string> = new Set(['and', 'but', 'so']);

const DONE_AT_END = /\b(?:i'?m|i am|i'?ve|i have|we'?re|we are)?\s*(?:done|finished)[\s.!]*$|\bthat'?s (?:it|all)[\s.!]*$/i;
const CHECKS_IN_AT_END = /\b(?:is|does|would)\s+(?:that|this|it)\s+(?:be\s+)?(?:okay|ok|right|fine|correct|alright|good|make sense|work)\W*$/i;

/** The last clause of a text: after the last punctuation mark or "and" / "but" / "so". */
export function lastClause(text: string): string[] {
  const pieces = text.split(/[.?!,;:]+/).map((p) => p.trim()).filter(Boolean);
  const words = wordsOf(pieces[pieces.length - 1] ?? '');
  let start = 0;
  for (let i = words.length - 1; i > 0; i -= 1) {
    if (CLAUSE_WORDS.has(words[i] ?? '')) {
      start = i + 1;
      break;
    }
  }
  const clause = words.slice(start);
  while (clause.length > 1 && LEAD_INS.has(clause[0] ?? '')) clause.shift();
  return clause;
}

export function endingOf(text: string): Ending {
  const t = text.trim();
  const words = wordsOf(t);
  if (words.length === 0) return 'dangling';
  if (words.every((w) => FILLERS.has(w))) return 'dangling';
  if (/\?["')\]]?$/.test(t)) return 'addressed';
  if (CHECKS_IN_AT_END.test(t) || DONE_AT_END.test(t)) return 'addressed';
  if (/\bwhat do you mean\b/i.test(t)) return 'addressed';
  if (parseLineRefs(t).length > 0) return 'addressed';
  if (QUESTION_CUES.has(lastClause(t)[0] ?? '')) return 'addressed';
  // A trailing filler ("… and um") is a pause to think; otherwise the one shared rule decides
  // (wave 6, decision 1), so the policy never answers a turn the assembler still holds, or the reverse.
  if (FILLERS.has(words[words.length - 1] ?? '') || cutOff(t)) return 'dangling';
  return 'complete';
}

/** How much silence closes a turn whose text ends like this. */
export function closeAfterMs(ending: Ending, floor: RoutingPolicy['floor']): number {
  if (ending === 'addressed') return floor.addressedMs;
  if (ending === 'complete') return floor.completeMs;
  return floor.danglingMs;
}

/** Joins pieces of text into one line: single spaces, nothing empty. */
export function joinText(parts: readonly string[]): string {
  return parts.map((p) => p.trim()).filter(Boolean).join(' ');
}

// ---- the coach's gate -------------------------------------------------------------------------

// Kept as ROT13 so that the source holds no profanity (rule: none in code, tests or fixtures).
const ROT13_PROFANITY = ['shpx', 'fuvg', 'qnza', 'ovgpu', 'penc', 'nff', 'ohyyfuvg', 'cvff', 'onfgneq', 'uryy'];
const rot13 = (s: string): string => s.replace(/[a-z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - 97 + 13) % 26) + 97));
export const PROFANITY: readonly string[] = ROT13_PROFANITY.map(rot13);
const FRUSTRATION = /\bfrustrat\w*|\bannoying\b|\bi give up\b|\bugh+\b|\bi hate\b/i;
export const MIN_TIP_WORDS = 6;

export function hasProfanity(text: string): boolean {
  const forms = (p: string) => [p, `${p}s`, `${p}es`, `${p}ing`, `${p}ed`, `${p}er`, `${p}y`, `${p}ty`, `${p}ting`, `${p}ted`];
  return wordsOf(text).some((w) => PROFANITY.some((p) => forms(p).includes(w)));
}

/**
 * May the coach give a live phrasing tip on this turn? Not on short turns, not on profanity or
 * frustration, not on Chinese turns.
 */
export function liveTipAllowed(line: { text: string; lang?: TurnLang }): boolean {
  if ((line.lang ?? 'en') !== 'en') return false;
  if (wordsOf(line.text).length < MIN_TIP_WORDS) return false;
  if (hasProfanity(line.text) || FRUSTRATION.test(line.text)) return false;
  return true;
}
