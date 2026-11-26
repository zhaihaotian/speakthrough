// Pure rules about the words of one candidate turn: how it ends (and so how long the silence
// before it closes must be), filler-only turns, Chinese in the draft, late finals that repeat a
// closed turn's tail, and the coach's gate. No clock, no I/O.

import { FILLER_WORDS } from '@/contracts';
import type { PendingAsk, RoutingPolicy, TurnLang } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { parseLineRefs } from './codeFacts';

/** How a turn's text ends, which decides how much silence closes it (routing.floor). */
export type Ending = 'addressed' | 'complete' | 'dangling';

const HAN = /[㐀-鿿豈-﫿]/;
const HAN_ALL = /[㐀-鿿豈-﫿]/g;
const FILLERS: ReadonlySet<string> = new Set(FILLER_WORDS);

/** Lowercase words, apostrophes kept ("you're"), numbers and Han characters included. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}]+(?:'[\p{L}]+)*/gu) ?? [];
}

export function hasHan(text: string): boolean {
  return HAN.test(text);
}

/** 'zh' when the draft is mostly Han, 'mixed' when it has some, 'en' otherwise. */
export function langOf(text: string): TurnLang {
  const han = (text.match(HAN_ALL) ?? []).length;
  if (han === 0) return 'en';
  const latin = (text.match(/[A-Za-z]+/g) ?? []).length;
  return latin === 0 ? 'zh' : 'mixed';
}

/** Latin-script words in a text ("give me a case" = 4). */
export function latinWords(text: string): number {
  return (text.match(/[A-Za-z]+(?:'[A-Za-z]+)*/g) ?? []).length;
}

/** Wave 12, S4: a draft with this many Latin words is English, whatever hearing's label says. */
export const ENGLISH_DRAFT_WORDS = 3;

/**
 * Wave 12, S4 (an English turn was labelled Chinese and got a Chinese-help card): outside the hold
 * key, a turn is Chinese ('zh' / 'mixed') only when hearing's text has Han characters AND the
 * English draft has fewer than ENGLISH_DRAFT_WORDS Latin words.
 */
export function chineseTurn(heard: { text: string; original?: string | null }, draft: string): boolean {
  const han = hasHan(heard.original ?? '') || hasHan(heard.text);
  return han && latinWords(draft) < ENGLISH_DRAFT_WORDS;
}

/** Wave 12, S2: the brain's reading may replace the line within this share of the longer text's word count. */
export const HEARD_SHARE = { min: 0.6, max: 1.6 } as const;

/**
 * Wave 12, S2: is the brain's reading a plausible text for the turn? Its word count lies within
 * 0.6 to 1.6 times the longer of the draft and the on-device text.
 */
export function plausibleReading(reading: string, draft: string, local: string): boolean {
  const longer = Math.max(wordsOf(draft).length, wordsOf(local).length);
  const n = wordsOf(reading).length;
  if (longer === 0 || n === 0) return false;
  return n >= longer * HEARD_SHARE.min && n <= longer * HEARD_SHARE.max;
}

/** Nothing but filler words ("um", "uh ah", "hmm"), or nothing at all. */
export function isFillerOnly(text: string): boolean {
  return wordsOf(text).every((w) => FILLERS.has(w));
}

/** Different words (case and punctuation aside). */
export function wordsDiffer(a: string, b: string): boolean {
  return wordsOf(a).join(' ') !== wordsOf(b).join(' ');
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

/** Words that carry content: not fillers, not lead-ins. */
export function contentWords(text: string): number {
  return wordsOf(text).filter((w) => !LEAD_INS.has(w)).length;
}

export interface EndingContext {
  /** The text completes an answer to the interviewer's open question: there is one. */
  pending: boolean;
  /**
   * The last unit of speech (the newest segment, or the interim): its first words are where a
   * question cue sits in speech with no punctuation ("Coins is" / "Like how many …").
   */
  lastUnit?: string;
}

export function endingOf(text: string, ctx: EndingContext): Ending {
  const t = text.trim();
  const words = wordsOf(t);
  if (words.length === 0) return 'dangling';
  if (words.every((w) => FILLERS.has(w))) return 'dangling';
  if (/\?["')\]]?$/.test(t)) return 'addressed';
  if (CHECKS_IN_AT_END.test(t) || DONE_AT_END.test(t)) return 'addressed';
  if (/\bwhat do you mean\b/i.test(t)) return 'addressed';
  if (parseLineRefs(t).length > 0) return 'addressed';
  const clauses = [lastClause(t), ...(ctx.lastUnit ? [lastClause(ctx.lastUnit)] : [])];
  if (clauses.some((c) => QUESTION_CUES.has(c[0] ?? ''))) return 'addressed';
  // A trailing filler ("… and um") is a pause to think; otherwise the one shared rule decides
  // (wave 6, decision 1), so the policy never answers a turn the assembler still holds, or the reverse.
  if (FILLERS.has(words[words.length - 1] ?? '') || cutOff(t)) return 'dangling';
  if (ctx.pending && contentWords(t) >= 4) return 'addressed';
  return 'complete';
}

/** The questions about complexity: the answer is a claim like "O(n) time", not an explanation. */
export const COMPLEXITY_ASKS: ReadonlySet<PendingAsk> = new Set<PendingAsk>([
  'complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity',
]);
// The on-device recogniser writes "O(n)" as "o of n", "oh of n" or "o n" (review m5).
const COMPLEXITY_WORDS = /\bo\s*\(|\b(?:o|oh)\s+of\b|\bo\s+n\b|\bn\s+log\b|\bbig\s*o\b|\b(?:linear|quadratic|cubic|constant|logarithmic|exponential|polynomial|log|squared|cubed|complexity|time|space|memory)\b|\bn\s*(?:\*|times|by)\s*\w+/i;

/** The text says something about time or space complexity. */
export function hasComplexityWords(text: string): boolean {
  return COMPLEXITY_WORDS.test(text);
}

/**
 * Does the turn's text count as completing an answer to the pending question (the 1.2 s rule)?
 * A complexity question is answered by a claim: an explanation that has none yet is still going
 * (evidence turn 23: "the DPI means the smallest number of coins …" was cut off at 1.2 s).
 */
export function answersPendingSoFar(pending: PendingAsk | null, text: string): boolean {
  if (pending === null) return false;
  if (COMPLEXITY_ASKS.has(pending)) return hasComplexityWords(text);
  return true;
}

/** How much silence closes a turn whose text ends like this. */
export function closeAfterMs(ending: Ending, floor: RoutingPolicy['floor']): number {
  if (ending === 'addressed') return floor.addressedMs;
  if (ending === 'complete') return floor.completeMs;
  return floor.danglingMs;
}

const MIN_REPEAT_WORDS = 2;

/**
 * A recogniser segment that arrives after a turn closed and repeats the words the closed turn
 * already showed (Chrome finalising the interim that was part of the draft): the words beyond
 * the repeat, or '' when it adds nothing. Compares case- and punctuation-free.
 */
export function beyondRepeat(closedDraft: string, incoming: string): string {
  const tail = wordsOf(closedDraft);
  const raw = incoming.trim().split(/\s+/).filter(Boolean);
  const norm = raw.map((w) => wordsOf(w).join(''));
  // One shared word is too weak a sign: a new turn may well start with the word the last one
  // ended on ("…is that right" / "right, so then …"). A one-word repeat counts only when it is
  // all the segment says.
  for (let k = Math.min(norm.length, tail.length); k > 0; k -= 1) {
    if (k < MIN_REPEAT_WORDS && k < norm.length) break;
    let same = true;
    for (let i = 0; i < k; i += 1) {
      if (norm[i] !== tail[tail.length - k + i]) {
        same = false;
        break;
      }
    }
    if (same) return raw.slice(k).join(' ');
  }
  return incoming.trim();
}

/** Joins segments into one line: single spaces, nothing empty. */
export function joinText(parts: readonly string[]): string {
  return parts.map((p) => p.trim()).filter(Boolean).join(' ');
}

// ---- hearing against the draft ---------------------------------------------------------------

/** Rough size in words: Latin words, plus Han characters at two per word (Han has no spaces). */
export function textSize(text: string): number {
  const han = (text.match(HAN_ALL) ?? []).length;
  const latin = wordsOf(text.replace(HAN_ALL, ' ')).length;
  return latin + han / 2;
}

/** A draft this long or longer can be checked against what hearing returns. */
const FIT_MIN_DRAFT = 5;
/**
 * Hearing that returns less than this share of the draft's size heard only a piece of the turn
 * (review m3: at 0.2, "so I" replaced a 10-word draft).
 */
const FIT_MIN_SHARE = 0.4;

/**
 * May hearing's text replace the draft? Not when it is far shorter: then the clip missed most of
 * the turn (a VAD that heard only its start), and the draft is the better record.
 */
export function heardFitsDraft(heard: { text: string; original?: string | null }, draft: string): boolean {
  const need = textSize(draft);
  if (need < FIT_MIN_DRAFT) return true;
  const got = Math.max(textSize(heard.text), heard.original ? textSize(heard.original) : 0);
  return got >= need * FIT_MIN_SHARE;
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
 * v0.3: may the coach give a live phrasing tip on this turn? Not when hearing changed a word
 * (`heardAs` set: the words may not be the candidate's), not on short turns, not on profanity or
 * frustration, not on Chinese turns.
 */
export function liveTipAllowed(line: { text: string; heardAs?: string | null; lang?: TurnLang; typed?: boolean }): boolean {
  if (line.heardAs !== undefined && line.heardAs !== null) return false;
  if ((line.lang ?? 'en') !== 'en') return false;
  if (wordsOf(line.text).length < MIN_TIP_WORDS) return false;
  if (hasProfanity(line.text) || FRUSTRATION.test(line.text)) return false;
  return true;
}
