// v0.3 code facts for one turn and the hearing/recogniser vocabulary. Pure functions: no clock, no
// runner calls. The runner package owns this file this iteration; the session controller calls it.

import type { CodeFacts, PublicProblem, SyntaxCheck } from '@/contracts';
import { clipLine } from './versions';

/** At most this many line references per turn. */
export const MAX_LINE_REFS = 3;
/** hearTurn `vocabulary` and SpeechInput.setPhrases take at most this many entries. */
export const MAX_VOCABULARY = 80;
/** Spoken line numbers go up to here ("line forty"). */
export const MAX_SPOKEN_LINE = 40;

const UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const UNIT_ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth'];
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40 };
const TEN_ORDINALS: Record<string, number> = { twentieth: 20, thirtieth: 30, fortieth: 40 };

/** 11 → 'eleven', 23 → 'twenty three' (1..40; digits beyond). */
export function numberWord(n: number): string {
  if (n >= 1 && n < 20) return UNITS[n] ?? String(n);
  if (n >= 20 && n <= MAX_SPOKEN_LINE) {
    const tens = Object.keys(TENS).find((word) => TENS[word] === n - (n % 10)) ?? '';
    return n % 10 === 0 ? tens : `${tens} ${UNITS[n % 10] ?? ''}`;
  }
  return String(n);
}

interface NumberToken {
  value: number;
  ordinal: boolean;
  /** Tokens it used. */
  length: number;
}

const DIGITS = /^(\d+)(st|nd|rd|th)?$/;

/** A number at tokens[i]: "11", "11th", "eleven", "eleventh", "twenty one", "twenty-first". */
function readNumber(tokens: string[], i: number): NumberToken | null {
  const word = tokens[i];
  if (word === undefined) return null;
  const digits = DIGITS.exec(word);
  if (digits) {
    const value = Number(digits[1]);
    return value >= 1 && value <= 9999 ? { value, ordinal: digits[2] !== undefined, length: 1 } : null;
  }
  const unit = UNITS.indexOf(word);
  if (unit > 0) return { value: unit, ordinal: false, length: 1 };
  const unitOrdinal = UNIT_ORDINALS.indexOf(word);
  if (unitOrdinal > 0) return { value: unitOrdinal, ordinal: true, length: 1 };
  const tenOrdinal = TEN_ORDINALS[word];
  if (tenOrdinal !== undefined) return { value: tenOrdinal, ordinal: true, length: 1 };
  const tens = TENS[word];
  if (tens === undefined) return null;
  // "twenty one", "twenty-one", "forty first"; "forty" alone.
  const skip = tokens[i + 1] === '-' ? 1 : 0;
  const next = tokens[i + 1 + skip] ?? '';
  const ones = UNITS.indexOf(next);
  if (ones > 0 && ones < 10) return { value: tens + ones, ordinal: false, length: 2 + skip };
  const onesOrdinal = UNIT_ORDINALS.indexOf(next);
  if (onesOrdinal > 0 && onesOrdinal < 10) return { value: tens + onesOrdinal, ordinal: true, length: 2 + skip };
  return { value: tens, ordinal: false, length: 1 };
}

const LINE_WORD = /^lines?$/;
// Between two named lines: "lines 10 and 11", "lines 10, 11", "line ten to twelve" (the ends only).
const CONNECTORS = new Set([',', 'and', 'or', 'to', 'through', 'thru', '-', '&']);
// After "line": "line number 11", "line no 11", "line # 11".
const NUMBER_WORDS = new Set(['number', 'no', '#']);

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/\d+(?:st|nd|rd|th)?|[a-z]+|[,&#-]/g) ?? [];
}

/**
 * Line numbers a turn names, in the order named, without repeats, at most 3: "line 11",
 * "line 11th", "11th line", "line eleven", "lines 10 and 11", "line ten to twelve" (the ends only).
 * A cardinal before "line" is not a reference ("one line of code", "three lines").
 */
export function parseLineRefs(text: string): number[] {
  const tokens = tokenize(text);
  const found: number[] = [];
  const add = (n: number): void => {
    if (found.length < MAX_LINE_REFS && !found.includes(n)) found.push(n);
  };
  let i = 0;
  while (i < tokens.length && found.length < MAX_LINE_REFS) {
    const token = tokens[i] ?? '';
    if (LINE_WORD.test(token)) {
      let j = i + 1;
      while (NUMBER_WORDS.has(tokens[j] ?? '')) j += 1;
      let number = readNumber(tokens, j);
      if (!number) {
        i += 1;
        continue;
      }
      add(number.value);
      j += number.length;
      // More numbers joined by connectors. "one" after a connector is too often the pronoun
      // ("line 11 and one more thing"); "1" is still read.
      while (CONNECTORS.has(tokens[j] ?? '')) {
        let k = j;
        while (CONNECTORS.has(tokens[k] ?? '')) k += 1;
        if (tokens[k] === 'one') break;
        number = readNumber(tokens, k);
        if (!number) break;
        add(number.value);
        j = k + number.length;
      }
      i = j;
      continue;
    }
    // "11th line", "the eleventh line", "twenty-first line".
    const ordinal = readNumber(tokens, i);
    if (ordinal?.ordinal && LINE_WORD.test(tokens[i + ordinal.length] ?? '')) {
      add(ordinal.value);
      i += ordinal.length + 1;
      continue;
    }
    i += ordinal ? ordinal.length : 1;
  }
  return found;
}

function codeRows(code: string): string[] {
  const body = code.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return body === '' ? [] : body.split('\n');
}

/**
 * CodeFacts for one turn: the named lines as they are in `code` NOW (trimmed of trailing spaces,
 * at most 120 characters), the named lines that do not exist, the syntax check the session ran
 * (null when it took over 300 ms or the runner was not ready), the line count, and whether `code`
 * differs from the last judged code (true when nothing was judged yet).
 */
export function buildCodeFacts(args: { text: string; code: string; judgedCode: string | null; syntax: SyntaxCheck | null }): CodeFacts {
  const rows = codeRows(args.code);
  const lines: CodeFacts['lines'] = [];
  const missingLines: number[] = [];
  for (const line of parseLineRefs(args.text)) {
    const row = rows[line - 1];
    if (row === undefined) missingLines.push(line);
    else lines.push({ line, text: clipLine(row.trimEnd()) });
  }
  return {
    lines,
    missingLines,
    syntax: args.syntax,
    codeLines: rows.length,
    changedSinceJudge: args.judgedCode === null || args.judgedCode !== args.code,
  };
}

// ---- vocabulary --------------------------------------------------------------------------------

const PYTHON_WORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif',
  'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or',
  'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'self',
  // Type names in signatures: nobody needs help being heard saying them.
  'int', 'str', 'list', 'dict', 'set', 'float', 'bool', 'tuple', 'Optional', 'List', 'Dict', 'Set', 'Tuple',
]);

const STOPWORDS = new Set([
  'the', 'and', 'that', 'this', 'with', 'from', 'each', 'into', 'than', 'then', 'there', 'their', 'which', 'where',
  'when', 'what', 'have', 'does', 'return', 'returns', 'given', 'listed', 'exactly', 'number', 'smallest', 'largest',
  'unlimited', 'other', 'every', 'only', 'more', 'most', 'least', 'some', 'such', 'also', 'must', 'will', 'your',
  'they', 'them', 'these', 'those', 'value', 'values', 'array', 'string', 'integer', 'integers', 'list',
]);

const MAX_CODE_IDENTIFIERS = 8;
const MAX_SUBSCRIPTS = 6;

/** Spoken DSA forms every interview needs, most useful first. */
const SPOKEN_FORMS = [
  'dp of i', 'dp zero', 'minus one', 'negative one', 'index', 'array', 'IndexError', 'time complexity',
  'space complexity', 'O of n', 'O of n squared', 'O of n log n', 'O of one', 'base case', 'edge case',
  'hash map', 'for loop', 'infinity',
];

/** coin_change → 'coin change'; maxProfit → 'max profit'. */
function spokenIdentifier(name: string): string {
  return name.replace(/_+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim();
}

function entryNames(entry: string): { fn: string | null; params: string[] } {
  const match = /def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(entry);
  if (!match) return { fn: null, params: [] };
  const params = (match[2] ?? '').split(',')
    .map((part) => part.split(/[:=]/)[0]?.trim().replace(/^\*+/, '') ?? '')
    .filter((name) => /^[A-Za-z_]\w*$/.test(name) && name !== 'self');
  return { fn: match[1] ?? null, params };
}

/** Content words of the statement, most frequent first: "coins", "amount", "combination". */
function statementNouns(statement: string): string[] {
  const counts = new Map<string, number>();
  for (const word of statement.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    if (!STOPWORDS.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([word]) => word);
}

/** Identifiers of the code, most used first; single letters and Python's own words left out. */
function codeIdentifiers(code: string): string[] {
  const withoutStrings = code.replace(/#.*$/gm, '').replace(/(["'])(?:\\.|(?!\1).)*\1/g, '');
  const counts = new Map<string, number>();
  for (const name of withoutStrings.match(/[A-Za-z_]\w*/g) ?? []) {
    if (name.length < 2 || PYTHON_WORDS.has(name)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

/** How subscripts in the code are said: dp[i] → "dp of i", dp[0] → "dp zero", dp[i - 1] → "dp of i minus one". */
function spokenSubscripts(code: string): string[] {
  const out: string[] = [];
  const pattern = /([A-Za-z_]\w*)\[\s*([A-Za-z_]\w*|\d+)\s*(?:([+-])\s*(\d+|[A-Za-z_]\w*))?\s*\]/g;
  for (const match of code.matchAll(pattern)) {
    const [, name, index, sign, offset] = match;
    if (!name || !index || PYTHON_WORDS.has(name)) continue;
    const spokenIndex = /^\d+$/.test(index) ? (index === '0' ? 'zero' : numberWord(Number(index))) : spokenIdentifier(index);
    let phrase = /^\d+$/.test(index) ? `${name} ${spokenIndex}` : `${name} of ${spokenIndex}`;
    if (sign && offset) {
      const spokenOffset = /^\d+$/.test(offset) ? numberWord(Number(offset)) : spokenIdentifier(offset);
      phrase = `${name} of ${spokenIndex} ${sign === '-' ? 'minus' : 'plus'} ${spokenOffset}`;
    }
    out.push(phrase);
  }
  return out;
}

/**
 * Words to listen for, at most 80, most useful first (hearTurn `vocabulary` and
 * SpeechInput.setPhrases): problem nouns from the statement and `entry` (coins, amount), parameter
 * and function names, identifiers in `code`, the problem's `speechPhrases`, and spoken DSA forms
 * ("dp of i", "dp zero", "minus one", "line one" … "line forty", "index", "array", "IndexError",
 * "time complexity", "O of n").
 */
export function buildVocabulary(problem: PublicProblem, code: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (phrase: string): void => {
    const text = phrase.trim();
    const key = text.toLowerCase();
    if (text === '' || seen.has(key) || out.length >= MAX_VOCABULARY) return;
    seen.add(key);
    out.push(text);
  };

  // Single letters ("s", "i") and Python's own words ("True") only bias the recogniser.
  const addName = (name: string): void => {
    if (name.length >= 2 && !PYTHON_WORDS.has(name)) add(name);
  };

  const { fn, params } = entryNames(problem.entry);
  for (const param of params) addName(param);
  for (const quoted of problem.statement.match(/`([^`]+)`/g) ?? []) {
    const inner = quoted.slice(1, -1);
    if (/^[A-Za-z_]\w*$/.test(inner)) addName(inner);
  }
  for (const noun of statementNouns(problem.statement)) add(noun);
  if (fn) {
    add(fn);
    add(spokenIdentifier(fn));
  }
  // Capped so that a long file cannot crowd out the problem's phrases and the line numbers.
  for (const name of codeIdentifiers(code).slice(0, MAX_CODE_IDENTIFIERS)) {
    add(name);
    if (name.includes('_') || /[a-z][A-Z]/.test(name)) add(spokenIdentifier(name));
  }
  for (const phrase of spokenSubscripts(code).slice(0, MAX_SUBSCRIPTS)) add(phrase);
  // The brief's order: the problem's curated phrases before the generic spoken forms and line numbers.
  for (const phrase of problem.speechPhrases) add(phrase);
  for (const phrase of SPOKEN_FORMS) add(phrase);
  for (let n = 1; n <= MAX_SPOKEN_LINE; n += 1) add(`line ${numberWord(n)}`);
  return out;
}
