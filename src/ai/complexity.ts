// Finds the time and space complexity a candidate stated, in written ("O(n log n)") or spoken
// ("O of n squared", "o n times k", "linear time") form, and returns them in the canonical form of
// @/shared/bigO. A claim in words ("O of amount times number of coins") is kept in the candidate's
// own terms ("O(amount * coins)"): the shared normaliser reads single letters only.
// Deterministic on purpose: the on-device model is not trusted with notation.

import type { PendingAsk } from '@/contracts';
import { normalizeBigO } from '@/shared/bigO';

const MENTION = new RegExp(
  [
    String.raw`\b(?:big[\s-]*)?(?:o|oh)\s*\(`,                       // O(
    String.raw`\b(?:big[\s-]*)?(?:o|oh)\s+of\s+`,                    // O of
    // o n (the recogniser drops "of"); "o k" also spells "OK", so it needs a complexity word after it.
    String.raw`\b(?:big[\s-]*)?o\s+(?=(?:[nm]|log)\b|k\s+(?:time|space|memory|times|plus|squared|log)\b)`,
    String.raw`\border\s+(?:of\s+)?(?=(?:n|m|k|log|one|1)\b)`,       // order n
    String.raw`\b(?:constant|logarithmic|linearithmic|linear|quadratic|cubic|exponential|factorial)\b`,
    String.raw`\b(?:n\s+squared|n\s+cubed|n\s+log\s+n|log\s+n)\b`,   // bare "n squared"
    // "the time complexity is amount times coins": a claim with no "O of" (wave 4, m6). An "O" right
    // after it is left to the patterns above.
    String.raw`\b(?:time|space)\s+complexity\s+(?:is|would\s+be|will\s+be|should\s+be)\s+(?!(?:big[\s-]*)?(?:o|oh)\b)`,
    // A product or a sum said with no "O" at all: "amount times the number of coins", "n multiplied by
    // m" (wave 9, decision 1). Matches nothing itself: the head of the expression, read below as BARE.
    String.raw`\b(?=(?:the\s+)?(?:(?:number|size|length|count)\s+of\s+(?:the\s+)?)?[a-z]+\s+(?:times|multiply|multiplies|multiplied\s+by|plus)\s+[a-z])`,
  ].join('|'),
  'gi',
);

// "O(n) for time and O(1) for space" (wave 6): "for the time" names the value as much as "in time".
const TIME_AFTER = /^[\s,)]*(?:in\s+|for\s+(?:the\s+)?)?(?:time|runtime|run\s*time)\b/i;
const SPACE_AFTER = /^[\s,)]*(?:in\s+|for\s+(?:the\s+)?)?(?:(?:extra|additional|auxiliary)\s+)?(?:space|memory)\b/i;
// One naming word may sit before the structure ("for the dp array"); a closed set, because "for the
// whole array" or "for each hash map lookup" is a time claim (wave 6 review M3).
const STORAGE_AFTER = /^[\s,)]*for\s+(?:the\s+|a\s+|an\s+|my\s+)?(?:(?:dp|memo|result|output|extra|new|helper|visited|seen|count|answer|prefix|auxiliary)\s+)?(?:hash\s*)?(?:map|set|dict|dictionary|table|array|list|stack|queue|heap|counter|counts?)\b/i;
// One value for both labels (wave 6): "time and space are both O(n)", "O(n) for both time and space".
const PAIR = String.raw`(?:the\s+)?(?:time|runtime|run\s*time|space|memory)\s+and\s+(?:the\s+)?(?:time|runtime|run\s*time|space|memory)`;
const BOTH_BEFORE = new RegExp(
  String.raw`\b(?:both\s+)?` + PAIR + String.raw`(?:\s*(?:complexit(?:y|ies)|are|is|'s|'re|would|will|should|both|be|like|um|uh|about|roughly|just|:))*\s*$`, 'i',
);
// "time and space are O(n) and O(1)": two values right after the pair split it, in the pair's order
// (wave 6 review M1). Only "and" or a comma between them.
const PAIR_GAP = /^[\s,)]*(?:and\s+)?$/i;
const PAIR_LABELS = new RegExp(String.raw`\b(?:the\s+)?(time|runtime|run\s*time|space|memory)\s+and\s+(?:the\s+)?(time|runtime|run\s*time|space|memory)`, 'gi');
const BOTH_AFTER = new RegExp(String.raw`^[\s,)]*(?:(?:in|for)\s+)?(?:both\s+)?` + PAIR + String.raw`\b`, 'i');
// "O(n) time and space O(1)": the "space" there labels the next value, not this one.
const LABELS_NEXT = /^\s*(?:complexity\s*)?(?:is|would\s+be|will\s+be|:)?\s*$/i;
// "the time and space complexity is n times k": the head names space; the words before it, both.
const OTHER_LABEL_BEFORE = /\b(?:time|runtime|space|memory)\s+and\s+(?:the\s+)?$/i;
const TIME_WORD = /\b(?:time|runtime|run\s*time)\b/gi;
const SPACE_WORD = /\b(?:space|memory)\b/gi;
// "it's linear", "runs in linear": the word alone is a complexity. "… is constant" is one only when
// time, space or complexity was named just before ("the space is constant", not "the size is constant").
const WORD_LEAD = /(?:\bit'?s|\bthat'?s|\bthis is|\bit is|\bthat is|\bruns in|\bstill)\s+$/i;
const WORD_SUBJECT = /\b(?:time|runtime|space|memory|complexity)\b[^.?!]{0,24}(?:\bis|\bare|\bbe|'s|\bstays|\bremains?)(?:\s+both)?\s+$/i;
// A label right in front of a value names it: "time O(n) space O(1)", "time is O of n, space is O of
// one" (wave 4, NM3: the label after the value used to win, so the time value became the space
// claim). No comma between: in "O(n) time, O(1) space" the "time," belongs to the value before it.
const LABEL_TAIL = String.raw`(?:\s+complexity)?(?:\s+(?:is|'s|would\s+be|will\s+be|should\s+be|was|stays|remains))?\s*:?(?:\s+(?:like|um|uh|about|roughly|just))?\s*$`;
// "at the same time O(n) space", "each time O(1)": "time" there is a phrase, not a label (wave 5 review m2).
const NOT_TIME_LABEL = String.raw`(?<!\b(?:same|each|every|one|first|last|next|any|this|that|a)\s+)`;
const TIME_BEFORE = new RegExp(String.raw`\b` + NOT_TIME_LABEL + String.raw`(?:time|runtime|run\s*time)` + LABEL_TAIL, 'i');
const SPACE_BEFORE = new RegExp(String.raw`\b(?:(?:extra|additional|auxiliary)\s+)?(?:space|memory)` + LABEL_TAIL, 'i');

type Role = 'time' | 'space' | 'both' | null;

interface Mention {
  value: string;
  role: Role;
}

function lastIndexOf(re: RegExp, text: string): number {
  let last = -1;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) last = m.index;
  return last;
}

/**
 * The role of a value, and how much of `after` its label used up (so the next value does not read
 * the same word as its own label in front).
 */
function labelRole(word: string): Role {
  return /^(?:space|memory)$/i.test(word) ? 'space' : 'time';
}

/** The pair's two roles in the order it named them: "space and time" gives space first. */
function pairRoles(before: string): [Role, Role] {
  let last: RegExpExecArray | null = null;
  PAIR_LABELS.lastIndex = 0;
  for (let m = PAIR_LABELS.exec(before); m; m = PAIR_LABELS.exec(before)) last = m;
  const first = labelRole(last?.[1] ?? 'time');
  return [first, first === 'time' ? 'space' : 'time'];
}

function roleOf(before: string, after: string, last: boolean): [Role, number, Role?] {
  const both = BOTH_BEFORE.exec(before);
  if (both) {
    if (!last && !/\bboth\b/i.test(both[0]) && PAIR_GAP.test(after)) {
      const [first, second] = pairRoles(both[0]);
      return [first, 0, second];
    }
    return ['both', 0];
  }
  if (TIME_BEFORE.test(before)) return ['time', 0];
  if (SPACE_BEFORE.test(before)) return ['space', 0];
  const bothAfter = BOTH_AFTER.exec(after);
  if (bothAfter && (last || !LABELS_NEXT.test(after.slice(bothAfter[0].length)))) return ['both', bothAfter[0].length];
  const time = TIME_AFTER.exec(after);
  if (time) return ['time', time[0].length];
  const space = SPACE_AFTER.exec(after) ?? STORAGE_AFTER.exec(after);
  if (space) return ['space', space[0].length];
  const t = lastIndexOf(TIME_WORD, before);
  const s = lastIndexOf(SPACE_WORD, before);
  if (t < 0 && s < 0) return [null, 0];
  return [t > s ? 'time' : 'space', 0];
}


// Single-letter variables and the words of a spoken expression ("O of n log n", "o n times k").
// Any letter but "a", "i" and "o", which are words in speech ("O of s times n where s is the amount").
const LETTER = /^[b-hj-np-z](?:\^\d+)?$/;
const SPOKEN_NUMBER: Record<string, string> = { one: '1', two: '2' };
// Spoken exponents: "n to the power of two".
const SPOKEN_EXPONENT: Record<string, string> = { one: '1', two: '2', three: '3', four: '4' };
// "the time complexity is two times faster": a comparison, not a claim (wave 5 review m3).
const COMPARATIVE = /^(?:faster|slower|better|worse|quicker|more|less|fewer|bigger|smaller|larger|greater|higher|lower|cheaper|longer|shorter)$/;
// A word that names a quantity ("amount", "coins") is a factor of its own, never a run of letters
// (N4: "O(amount times coins)" became O(a*c*i*m*n^2*o^2*s*t*u)). These words are never one.
const NOT_A_FACTOR = new Set([
  'time', 'times', 'space', 'memory', 'complexity', 'runtime', 'run', 'and', 'or', 'but', 'is', 'it', 'its', 'we', 'you', 'that',
  'this', 'so', 'because', 'since', 'where', 'which', 'with', 'for', 'in', 'on', 'at', 'to', 'of', 'as', 'if', 'then', 'than',
  'course', 'think', 'guess', 'believe', 'mean', 'would', 'will', 'be', 'was', 'are', 'total', 'overall', 'extra', 'plus',
  'squared', 'cubed', 'log', 'sqrt', 'one', 'two', 'all', 'them', 'my', 'our', 'your', 'some', 'any', 'each', 'every', 'what',
]);
// Skipped in front of a word factor: "number of coins" → coins.
const FILLER = /^(?:the|a|an|number|size|length|count)$/;
// Hesitation and hedge words, common in non-native speech: "O of um n", "O of like n squared".
// Skipped before any factor; read as a factor they became the claim (wave 4 review M1).
const HESITATION = new Set([
  'um', 'umm', 'uh', 'uhm', 'er', 'erm', 'hmm', 'ah', 'like', 'well', 'maybe', 'probably', 'basically', 'just', 'kind', 'sort',
  'kinda', 'sorta', 'roughly', 'about', 'around', 'approximately', 'actually', 'really', 'only', 'still', 'also', 'something',
  'i', 'think', 'guess', 'believe', 'mean',
]);
// A lone word claim ("O of amount") needs a sign that it is a complexity: a time/space word in the clause.
const CLAIM_WORD = /\b(?:time|runtime|space|memory|complexity)\b/i;
// "every time", "at the same time", "this time": phrases, not a claim word (wave 9).
const TIME_PHRASE = /\b(?:same|each|every|one|first|last|next|any|this|that|a|some|more|no)\s+time\b/gi;
// Spoken counts: "three times the amount" is a multiple, not a complexity (wave 9).
const COUNT_WORD = /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|hundred|thousand|million|twice|half|double|triple|many|few|several)$/;
// Size variables that are a complexity on their own in a bare product: "n times m".
const SIZE_LETTER = /^[nmk]$/;

type Piece =
  | { kind: 'letter' | 'num' | 'log'; text: string }
  | { kind: 'word'; text: string }
  | { kind: 'op'; text: '*' | '+' }
  | { kind: 'pow'; text: '^2' | '^3' };

const TOKEN = /\s*([a-z0-9^*+]+)/gi;
// "two to the n", "2 to the power of n": an exponent after a number or a letter.
const TO_THE = /^\s*to\s+the\s+(?:power\s+(?:of\s+)?)?([b-hj-np-z]|\d+|one|two|three|four)\b/i;

function factorOf(token: string): Piece | null {
  if (LETTER.test(token)) return { kind: 'letter', text: token };
  if (/^\d+$/.test(token) || token in SPOKEN_NUMBER) return { kind: 'num', text: SPOKEN_NUMBER[token] ?? token };
  if (token === 'log') return { kind: 'log', text: 'log' };
  return null;
}

/**
 * Reads a spoken or written expression from `from`: stops at the first word that cannot be part of
 * it. `words` lets quantity words be factors (not after "oh of", where "oh of course" is speech).
 * Returns [canonical, endIndex].
 */
function readExpression(text: string, from: number, words: boolean): [string | null, number] {
  const rest = text.slice(from);
  const tokens: { token: string; index: number; end: number }[] = [];
  for (const m of rest.matchAll(TOKEN)) tokens.push({ token: (m[1] ?? '').toLowerCase(), index: m.index, end: m.index + m[0].length });
  const pieces: Piece[] = [];
  let consumed = 0;
  // Where the next token must start (skipped words move it; only pieces move `consumed`).
  let scanned = 0;
  // A word factor reached through "the" / "number of" is a quantity, not a stray word.
  let named = false;
  const last = (): Piece | undefined => pieces[pieces.length - 1];
  const wantsFactor = (): boolean => { const p = last(); return p === undefined || p.kind === 'op'; };
  for (let i = 0; i < tokens.length; i += 1) {
    const { token, index, end } = tokens[i]!;
    if (index !== scanned) break;
    scanned = end;
    const prev = last();
    const next = tokens[i + 1]?.token ?? '';
    let piece: Piece | null = null;
    const base = prev?.kind === 'num' || prev?.kind === 'letter' ? prev : null;
    const power = token === 'to' && base ? TO_THE.exec(rest.slice(index)) : null;
    if (power && base) {
      const said = (power[1] ?? '').toLowerCase();
      const exponent = SPOKEN_EXPONENT[said] ?? said;
      pieces[pieces.length - 1] = { kind: base.kind, text: `${base.text}^${exponent}` };
      consumed = index + power[0].length;
      scanned = consumed;
      while (i + 1 < tokens.length && tokens[i + 1]!.index < scanned) i += 1;
      continue;
    }
    if (token === 'times' || token === '*' || token === 'multiply' || token === 'multiplies' || (token === 'multiplied' && next === 'by')) {
      piece = prev && prev.kind !== 'op' ? { kind: 'op', text: '*' } : null;
      // "multiplied by", "multiply by": the "by" is part of the operator.
      if (piece && next === 'by' && token !== 'times' && token !== '*') { i += 1; scanned = tokens[i]!.end; }
    }
    else if (token === 'plus' || token === '+') piece = prev && prev.kind !== 'op' ? { kind: 'op', text: '+' } : null;
    else if (token === 'squared' || token === 'cubed') piece = prev && prev.kind !== 'op' ? { kind: 'pow', text: token === 'squared' ? '^2' : '^3' } : null;
    else if (prev?.kind === 'word') piece = null; // after a word only an operator or a power continues
    else if (factorOf(token)) piece = factorOf(token);
    else if (wantsFactor() && (HESITATION.has(token) || token === 'of')) continue;
    else if (words && wantsFactor() && FILLER.test(token)) { named = true; continue; }
    else if (words && wantsFactor() && /^[a-z]{2,}$/.test(token) && !NOT_A_FACTOR.has(token)) {
      // A word right before a letter or a number is speech, not a factor: "O of okay n".
      if (factorOf(next)) continue;
      piece = { kind: 'word', text: token };
    }
    if (!piece) break;
    pieces.push(piece);
    consumed = end;
  }
  // "log" needs its argument and an operator needs a right-hand side.
  while (pieces.length && (last()?.kind === 'op' || last()?.kind === 'log')) pieces.pop();
  if (pieces.length === 0) return [null, from];
  const endIndex = from + consumed;
  if (!pieces.some((p) => p.kind === 'word')) {
    return [normalizeBigO(`o(${pieces.map((p) => p.text).join(' ')})`), endIndex];
  }
  if (pieces.length === 1 && !named && !nearClaimWord(text, from, endIndex)) return [null, from];
  const lastWord = [...pieces].reverse().find((p) => p.kind === 'word');
  if ((lastWord && COMPARATIVE.test(lastWord.text)) || /^\s+than\b/i.test(text.slice(endIndex))) return [null, from];
  // A word expression is kept in the candidate's own terms: the shared normaliser reads letters only.
  let out = '';
  for (const p of pieces) {
    if (p.kind === 'op') out += ` ${p.text} `;
    else if (p.kind === 'pow') out += p.text;
    else out += out && !out.endsWith(' ') ? ` ${p.text}` : p.text;
  }
  return [`O(${out.trim()})`, endIndex];
}

/** "the space is O of amount", "O of amount time": a time/space word in the same clause. */
function nearClaimWord(text: string, start: number, end: number): boolean {
  const before = text.slice(Math.max(0, start - 60), start).split(/[.?!;,]|\band\b|\bbut\b/i).pop() ?? '';
  return CLAIM_WORD.test(before) || TIME_AFTER.test(text.slice(end)) || SPACE_AFTER.test(text.slice(end)) || STORAGE_AFTER.test(text.slice(end));
}

/** Reads a parenthesised expression starting right after "O(". Returns [canonical, endIndex]. */
function readParen(text: string, from: number): [string | null, number] {
  let depth = 1;
  for (let i = from; i < Math.min(text.length, from + 40); i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth !== 0) continue;
      const inner = text.slice(from, i);
      if (!hasQuantityWord(inner)) return [normalizeBigO(`o(${inner})`), i + 1];
      const [value, end] = readExpression(text, from, true);
      // Read to the closing paren: that is the claim. Otherwise keep their own expression.
      if (value && text.slice(end, i).trim() === '') return [value, i + 1];
      const own = inner.replace(/\btimes\b/gi, '*').replace(/\bplus\b/gi, '+').replace(/\s+/g, ' ').trim();
      return [own ? `O(${own})` : null, i + 1];
    }
  }
  return readExpression(text, from, true);
}

function hasQuantityWord(inner: string): boolean {
  return (inner.toLowerCase().match(/[a-z]{2,}/g) ?? []).some((w) => !/^(?:log|sqrt|times|plus|squared|cubed)$/.test(w));
}

/**
 * A product or a sum with no "O" in front (wave 9): "amount multiply the number of coins", "n times m".
 * It is a claim when every factor is a size letter (n, m, k), or when the interviewer asked for a
 * complexity, or when time or space is named in the same clause. Counts ("two times", "three times
 * the amount") never are.
 */
function readBare(text: string, start: number, asked: boolean): [string | null, number] {
  const [value, end] = readExpression(text, start, true);
  if (!value || !/[*+]/.test(value)) return [null, start];
  const factors = value.slice(2, -1).split(/\s*[*+]\s*/).map((f) => f.replace(/\^\d+$/, ''));
  if (factors.some((f) => /^\d+$/.test(f) || COUNT_WORD.test(f))) return [null, start];
  if (factors.every((f) => SIZE_LETTER.test(f)) || asked) return [value, end];
  const clause = (text.slice(Math.max(0, start - 60), start).split(/[.?!;,]|\band\b|\bbut\b/i).pop() ?? '').replace(TIME_PHRASE, '');
  return CLAIM_WORD.test(clause) || TIME_AFTER.test(text.slice(end)) || SPACE_AFTER.test(text.slice(end)) ? [value, end] : [null, start];
}

function findMentions(text: string, asked: boolean): Mention[] {
  const found: Mention[] = [];
  let prevEnd = 0;
  // The second value of "time and space are X and Y".
  let paired: Role | undefined;
  MENTION.lastIndex = 0;
  for (let m = MENTION.exec(text); m; m = MENTION.exec(text)) {
    const head = m[0].toLowerCase();
    const start = m.index;
    let value: string | null;
    let end: number;
    let role: Role | undefined;
    if (head === '') [value, end] = readBare(text, start, asked);
    else if (head.endsWith('(')) [value, end] = readParen(text, start + m[0].length);
    else if (/complexity\s/.test(head)) {
      [value, end] = readExpression(text, start + m[0].length, true);
      // One word alone ("the time complexity is something …") is not a claim; "linear" is read by
      // the word pattern on the next pass.
      if (value && /^O\([a-z]{2,}\)$/.test(value)) { value = null; end = start + m[0].length; }
      role = OTHER_LABEL_BEFORE.test(text.slice(Math.max(0, start - 24), start)) ? 'both' : head.startsWith('time') ? 'time' : 'space';
    }
    else if (/\bof\s+$/.test(head)) [value, end] = readExpression(text, start + m[0].length, !/\boh\s+of\s+$/.test(head));
    else if (head.startsWith('order') || /^(?:big[\s-]*)?o\s+$/.test(head)) [value, end] = readExpression(text, start + m[0].length, false);
    else if (/^(?:n\s|log)/.test(head)) { value = normalizeBigO(`o(${head})`); end = start + m[0].length; }
    else {
      // A word like "linear" counts only next to time/space/complexity, or after "it's".
      end = start + m[0].length;
      const after = text.slice(end, end + 30);
      const lead = text.slice(Math.max(0, start - 48), start);
      const near = /^\s+(?:(?:in|extra|additional|auxiliary|run)\s+)?(?:time|runtime|space|memory|complexity)\b/i.test(after)
        || WORD_LEAD.test(lead) || WORD_SUBJECT.test(lead);
      value = near ? normalizeBigO(head) : null;
    }
    if (value) {
      const before = text.slice(prevEnd, start).slice(-60);
      MENTION.lastIndex = end;
      const next = MENTION.exec(text);
      const after = text.slice(end, next ? next.index : end + 40);
      const [valueRole, labelLength, nextRole] = role ? [role, 0] : paired ? [paired, 0] : roleOf(before, after, next === null);
      paired = nextRole;
      found.push({ value, role: valueRole });
      prevEnd = end + labelLength;
    }
    MENTION.lastIndex = Math.max(end, start + 1);
  }
  return found;
}

/** The asks to which a bare product is an answer. */
const COMPLEXITY_ASKS: readonly (PendingAsk | null)[] = ['complexity', 'timeComplexity', 'spaceComplexity', 'confirmComplexity'];

export interface StatedComplexity {
  time: string | null;
  space: string | null;
}

/**
 * The complexities stated in an utterance. A value with no "time" or "space" near it is taken as
 * time, unless the interviewer just asked for the space complexity.
 */
export function extractComplexity(utterance: string, pending: PendingAsk | null = null): StatedComplexity {
  const text = utterance.replace(/[‘’]/g, "'");
  const out: StatedComplexity = { time: null, space: null };
  const unlabelled: string[] = [];
  for (const mention of findMentions(text, COMPLEXITY_ASKS.includes(pending))) {
    if (mention.role === 'time') out.time ??= mention.value;
    else if (mention.role === 'space') out.space ??= mention.value;
    else if (mention.role === 'both') { out.time ??= mention.value; out.space ??= mention.value; }
    else unlabelled.push(mention.value);
  }
  const first: keyof StatedComplexity = pending === 'spaceComplexity' ? 'space' : 'time';
  const second: keyof StatedComplexity = first === 'time' ? 'space' : 'time';
  const [a, b] = unlabelled;
  if (a !== undefined) {
    if (out[first] === null) out[first] = a;
    // A second bare value is the other one only when both were asked for; otherwise it is usually
    // a comparison ("the brute force was O(n^2)") and guessing would tick the wrong box.
    else if (out[second] === null && unlabelled.length === 1 && pending === 'complexity') out[second] = a;
  }
  if (b !== undefined && out[second] === null && (pending === 'complexity' || pending === 'confirmComplexity')) out[second] = b;
  return out;
}
