// Pure rules about the words of one candidate turn: how it ends (and so how long the silence
// before it closes must be), and the coach's length gate. No clock, no I/O.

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

export const MIN_TIP_WORDS = 6;

/** May the coach be asked for a live phrasing tip on this turn? English turns of some length only. */
export function liveTipAllowed(line: { text: string; lang?: TurnLang }): boolean {
  return (line.lang ?? 'en') === 'en' && wordsOf(line.text).length >= MIN_TIP_WORDS;
}
