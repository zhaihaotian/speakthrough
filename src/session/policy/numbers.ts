// The value a candidate says their code returns: "we definitely return -1", "return negative one",
// "zero". The policy compares it with the failing test's expected value: agreement words are banned
// when they differ.

import { words } from './cues';

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, none: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19,
};
const TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SIGN = new Set(['minus', 'negative']);
const RETURN = new Set(['return', 'returns', 'returning', 'returned', 'give', 'gives', 'get', 'gets', 'output', 'outputs']);
/**
 * "is" and "be" state a value only after what the code gives ("it is minus one", "the answer would
 * be 3"): "the array is one too short" is a diagnosis, not a return value (wave-5 check M2).
 */
const COPULA = new Set(['is', 'be', 's']);
const GIVEN = new Set(['it', 'answer', 'result', 'output', 'that', 'this', 'value']);
/** After these a number measures something ("one too short", "one more element"): not a value. */
const MEASURE = new Set([
  'too', 'more', 'less', 'fewer', 'short', 'shorter', 'long', 'longer', 'off', 'element', 'elements', 'index', 'indexes',
  'bigger', 'smaller', 'extra', 'past', 'slot', 'slots', 'step', 'steps', 'item', 'items', 'time', 'times', 'of',
]);

interface Found {
  index: number;
  value: number;
}

/** "-1" stays one token here, so the sign of a written number survives. */
function tokens(text: string): string[] {
  return text.slice(0, 2000).toLowerCase().replace(/(\d),(\d{3})/g, '$1$2').match(/-?\d+(?:\.\d+)?|[a-z]+/g) ?? [];
}

function numbersIn(list: string[]): Found[] {
  const found: Found[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const word = list[i] ?? '';
    const sign = SIGN.has(word) ? -1 : 1;
    const at = sign === -1 ? i + 1 : i;
    const token = list[at] ?? '';
    let value: number | null = null;
    let end = at;
    if (/^-?\d+(\.\d+)?$/.test(token)) value = Number(token);
    else if (token in TENS) {
      value = TENS[token] ?? 0;
      const next = list[at + 1] ?? '';
      if (next in UNITS && (UNITS[next] ?? 0) < 10 && (UNITS[next] ?? 0) > 0) {
        value += UNITS[next] ?? 0;
        end = at + 1;
      }
    } else if (token in UNITS && token !== 'oh' && token !== 'none') value = UNITS[token] ?? 0;
    if (value === null) continue;
    found.push({ index: i, value: sign * value });
    i = end;
  }
  return found;
}

/** The index of the word after the number found at `f` (past its sign and a "twenty one"). */
function afterNumber(list: string[], f: Found): number {
  let i = f.index;
  if (SIGN.has(list[i] ?? '')) i += 1;
  if ((list[i] ?? '') in TENS && (list[i + 1] ?? '') in UNITS) i += 1;
  return i + 1;
}

/**
 * The value they state, as a string ('-1', '0'), or null when none is stated or it is ambiguous.
 * A number right after "return"/"gives" (within three words) wins; otherwise the only number said.
 * "one" is too common a word to count unless it follows such a verb or a sign.
 */
export function statedValue(text: string): string | null {
  const list = tokens(text);
  const found = numbersIn(list);
  const values = found.filter((f) => !MEASURE.has(list[afterNumber(list, f)] ?? ''));
  for (const f of values) {
    const from = Math.max(0, f.index - 3);
    const before = list.slice(from, f.index);
    if (before.some((w) => RETURN.has(w))) return String(f.value);
    const verb = before.findIndex((w) => COPULA.has(w));
    if (verb >= 0 && list.slice(Math.max(0, from + verb - 2), from + verb).some((w) => GIVEN.has(w))) return String(f.value);
  }
  const clear = values.filter((f) => list[f.index] !== 'one' || SIGN.has(list[f.index] ?? ''));
  if (clear.length === 1) return String(clear[0]?.value);
  return null;
}

/** '-1' and ' -1 ' and '-1.0' are the same value; anything not numeric compares as text. */
export function sameValue(a: string, b: string): boolean {
  const x = Number(a.trim());
  const y = Number(b.trim());
  if (a.trim() !== '' && b.trim() !== '' && Number.isFinite(x) && Number.isFinite(y)) return x === y;
  return words(a).join(' ') === words(b).join(' ');
}
