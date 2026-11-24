// What the interviewer's voice says for a line that quotes code (wave 4 decision 6, wave 5 item 5).
// The transcript keeps the code as written; read aloud, symbols are noise or misread ("dp bracket i
// minus value bracket plus one"). Each backtick span gets a spoken form a non-native listener can
// follow: `dp[i - value] + 1` → "dp of i minus value, plus 1", and a test input written outside
// backticks (`coins = [3, 7], amount = 0`) → "coins 3 and 7, amount 0". Pure, no I/O.

const OPERATORS: Readonly<Record<string, string>> = {
  '==': 'equals',
  '!=': 'does not equal',
  '<=': 'is at most',
  '>=': 'is at least',
  '<': 'is less than',
  '>': 'is greater than',
  '+=': 'increases by',
  '-=': 'decreases by',
  '*=': 'is multiplied by',
  '/=': 'is divided by',
  '->': 'returns',
  '**': 'to the power of',
  '^': 'to the power of',
  '//': 'divided by',
  '+': 'plus',
  '-': 'minus',
  '*': 'times',
  '/': 'divided by',
  '%': 'mod',
  '=': 'is set to',
};

const ARITHMETIC: ReadonlySet<string> = new Set(['+', '-', '*', '/', '//', '%', '**', '^']);
const POWERS: Readonly<Record<string, string>> = { 2: 'squared', 3: 'cubed' };
/** 1e9 and friends, as people say them. */
const TENS: Readonly<Record<string, string>> = {
  3: 'one thousand', 4: 'ten thousand', 5: 'one hundred thousand', 6: 'one million', 7: 'ten million',
  8: 'one hundred million', 9: 'one billion', 12: 'one trillion',
};
const OPENERS: Readonly<Record<string, string>> = { '[': ']', '(': ')', '{': '}' };
/** Statements whose spoken form reads after "Line 11" as "says …", not "is …". */
const KEYWORD_START = /^(if|elif|else|for|while|return|def|class|import|from|with|try|except|raise|break|continue|pass)\b/;

const TOKEN = /\s+|==|!=|<=|>=|\+=|-=|\*=|\/=|->|\*\*|\/\/|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|'[^']*'|"[^"]*"|[\s\S]/g;

/** Names that read better as words than as letters. */
const NAMES: Readonly<Record<string, string>> = { len: 'the length of', inf: 'infinity' };

type Kind = 'value' | 'close' | 'op' | 'open' | 'start' | 'keyword';

/**
 * Python words that are not names: a bracket after them is a list or a group, not a call or an
 * index (`return []` is "return an empty list", not "return of nothing"; session-review m2).
 */
const KEYWORDS: ReadonlySet<string> = new Set([
  'return', 'if', 'elif', 'else', 'while', 'for', 'in', 'not', 'and', 'or', 'is', 'yield', 'lambda', 'assert', 'del',
]);
/** Statement heads: brackets right after them hold the whole condition or value. */
const HEADS: ReadonlySet<string> = new Set(['if', 'elif', 'while', 'return', 'yield', 'assert']);
/** String prefixes: `f"{x}"` is an f-string, not a name "f" and a string. */
const STRING_PREFIX = /^(?:[fFrRbBuU]|[fFrRbB]{2})$/;

function nameWords(name: string): string {
  return name.replace(/_+/g, ' ').trim();
}

function numberWords(token: string): string {
  const exp = /^(\d+(?:\.\d+)?)[eE]\+?(-?\d+)$/.exec(token);
  if (!exp) return token;
  const [, mantissa = '', power = ''] = exp;
  return (mantissa === '1' ? TENS[power] : undefined) ?? `${mantissa} times 10 to the power of ${power}`;
}

function tokensOf(code: string): string[] {
  return (code.trim().match(TOKEN) ?? []).filter((t) => !/^\s+$/.test(t));
}

/** Index of the bracket that closes the one at `from`, or the end. */
function matching(tokens: readonly string[], from: number): number {
  const open = tokens[from] ?? '';
  const close = OPENERS[open];
  let depth = 0;
  for (let i = from; i < tokens.length; i += 1) {
    if (tokens[i] === open) depth += 1;
    else if (tokens[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return tokens.length;
}

/** Splits tokens at `sep` outside brackets. */
function splitTop(tokens: readonly string[], sep: string): string[][] {
  const parts: string[][] = [[]];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i] ?? '';
    if (OPENERS[t] !== undefined) {
      const end = matching(tokens, i);
      parts[parts.length - 1]?.push(...tokens.slice(i, end + 1));
      i = end;
    } else if (t === sep) {
      parts.push([]);
    } else {
      parts[parts.length - 1]?.push(t);
    }
  }
  return parts;
}

/** "nums[i:j]" → "from i to j", "s[::-1]" → "reversed". */
function sliceWords(parts: readonly string[][]): string {
  const [s = '', e = '', by = ''] = parts.map((p) => render(p));
  if (by === 'minus 1' && s === '' && e === '') return 'reversed';
  const range = s !== '' && e !== '' ? `from ${s} to ${e}` : s !== '' ? `from ${s} on` : e !== '' ? `up to ${e}` : 'all of it';
  return by !== '' ? `${range}, in steps of ${by}` : range;
}

/** A group in brackets of its own (not a call): "(amount + 1)" → "the sum of amount and 1". */
function groupWords(inner: readonly string[]): string {
  const sum = splitTop(inner, '+');
  const plain = (part: readonly string[]) => part.length > 0 && !part.some((t) => ARITHMETIC.has(t));
  if (sum.length === 2 && sum.every(plain)) return `the sum of ${render(sum[0] ?? [])} and ${render(sum[1] ?? [])}`;
  // Any other group: a pause on each side keeps it together for the listener.
  return `, ${render(inner)} ,`;
}

function render(tokens: readonly string[]): string {
  const out: string[] = [];
  /** What came before, for "dp[" (of) versus "[" (a list) and the comma after a closed group. */
  let prev: Kind = 'start';
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? '';
    const next = tokens[i + 1] ?? '';
    const afterValue = prev === 'value' || prev === 'close';
    if (/^[A-Za-z_]/.test(token)) {
      if (token === 'len' && next === '(') {
        const end = matching(tokens, i + 1);
        out.push(NAMES.len ?? token, render(tokens.slice(i + 2, end)));
        i = end;
        prev = 'close';
        continue;
      }
      if (STRING_PREFIX.test(token) && /^['"]/.test(next)) {
        // An f-string reads as its text, with each {expression} said in words.
        out.push(stringWords(next.slice(1, -1).replace(/\{([^{}]*)\}/g, (_m, expr: string) => ` ${render(tokensOf(expr))} `)));
        i += 1;
        prev = 'value';
        continue;
      }
      const spoken = NAMES[token] ?? nameWords(token);
      if (spoken !== '') out.push(spoken);
      prev = KEYWORDS.has(token) ? 'keyword' : 'value';
      continue;
    }
    if (/^\d/.test(token)) {
      out.push(numberWords(token));
      prev = 'value';
      continue;
    }
    if (/^['"]/.test(token)) {
      const inner = token.slice(1, -1);
      out.push(NAMES[inner] ?? stringWords(inner));
      prev = 'value';
      continue;
    }
    if (OPENERS[token] !== undefined) {
      const end = matching(tokens, i);
      const inner = tokens.slice(i + 1, end);
      const before = tokens[i - 1] ?? '';
      i = end;
      if (token === '{') out.push(inner.length === 0 ? 'an empty dictionary' : `a dictionary of ${render(inner)}`);
      else if (token === '[' && afterValue) {
        const slice = splitTop(inner, ':');
        out.push(slice.length > 1 ? sliceWords(slice) : inner.length === 0 ? 'of nothing' : `of ${render(inner)}`);
      } else if (token === '[') out.push(inner.length === 0 ? 'an empty list' : `a list of ${render(inner)}`);
      else if (afterValue) {
        if (inner.length > 0) out.push(`of ${render(inner)}`);
      } else {
        // After `if` / `while` the brackets only hold the condition: no pause needed around it. After
        // `not` / `and` / `or` they change the meaning ("not (a and b)"), so the pause stays (review m2).
        const group = groupWords(inner);
        out.push(prev === 'keyword' && HEADS.has(before) && group.startsWith(',') ? render(inner) : group);
      }
      prev = 'close';
      continue;
    }
    if (token === ']' || token === ')' || token === '}') continue;
    if (token === ',') {
      out.push(',');
      prev = 'op';
      continue;
    }
    if (token === ':') {
      // A trailing colon ends a Python header: nothing to say. Inside, it separates (type hints).
      if (next !== '') out.push(',');
      prev = 'op';
      continue;
    }
    if (token === '.') {
      out.push('dot');
      prev = 'op';
      continue;
    }
    if ((token === '^' || token === '**') && POWERS[next] !== undefined) {
      out.push(POWERS[next] ?? '');
      i += 1;
      prev = 'value';
      continue;
    }
    const word = OPERATORS[token];
    if (word !== undefined) {
      // "dp[i - value] + 1": the pause tells the listener the group ended before the arithmetic.
      if (prev === 'close' && ARITHMETIC.has(token)) out.push(',');
      out.push(word);
      prev = 'op';
      continue;
    }
    // Anything else (#, @, backslashes) is not worth saying.
  }
  return tidy(out.join(' '));
}

/** A string's text as said; an empty one is named (`t = ""` read as "t" and nothing was lost on the listener). */
function stringWords(inner: string): string {
  return inner.trim() === '' ? 'an empty string' : nameWords(inner);
}

function tidy(text: string): string {
  return text
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
    .replace(/^,\s*|,\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The spoken form of one piece of code (the inside of a backtick span). */
export function spokenCode(code: string): string {
  return render(tokensOf(code));
}

/** `dp[i] = x` → ["dp of i", "x"]; null when the code is not one plain assignment. */
function assignment(code: string): [string, string] | null {
  const parts = splitTop(tokensOf(code), '=');
  if (parts.length !== 2 || parts.some((p) => p.length === 0)) return null;
  return [render(parts[0] ?? []), render(parts[1] ?? [])];
}

/** A value written in a test input: `[3, 7]` → "3 and 7", `[]` → "an empty list". */
function valueWords(value: string): string {
  if (/^['"]/.test(value)) return stringWords(value.slice(1, -1));
  const power = /^(-?\d+)\^(\d+)$/.exec(value);
  if (power) return `${power[1] ?? ''} ${POWERS[power[2] ?? ''] ?? `to the power of ${power[2] ?? ''}`}`;
  if (/^\d+(?:\.\d+)?[eE]\+?\d+$/.test(value)) return numberWords(value);
  if (!value.startsWith('[')) return value;
  const items = value.slice(1, -1).split(',').map((v) => v.trim()).filter(Boolean).map((v) => valueWords(v));
  if (items.length === 0) return 'an empty list';
  if (items.length === 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`;
}

const PLAIN_ASSIGNMENT = /\b([A-Za-z_]\w*) = (\[[^\]\n]*\]|-?\d+(?:\.\d+)?(?:\^\d+|[eE]\+?\d+)?|'[^'\n]*'|"[^"\n]*")/g;
/** Between two assignments of one input list: "coins = [3, 7], amount = 0". */
const LIST_GAP = /^\s*(?:,\s*(?:and\s+)?|and\s+)$/;
/** Before a single assignment, these make it a test input: "try amount = 0", "with n = 5". */
const INPUT_WORD = /\b(?:try|trying|with|for|on|input|inputs|say|like|case)\s*:?\s*$/i;
/** Before an assignment, a verb that takes "<name> to <value>": "Set amount = 0" → "Set amount to 0". */
const SET_WORD = /\b(?:set|sets|setting|initiali[sz]e|initiali[sz]es|reset|resets)\s+$/i;
/** "Let amount = 7" → "Let amount be 7". */
const LET_WORD = /\blet\s+$/i;
/** A condition: "If n = 10^5 and k = 3" is two statements, not one input list. */
const CONDITION = /\b(?:if|when|whenever|once|since|because|unless|suppose|assume|assuming)\s+$/i;

/**
 * Test inputs written outside backticks: "coins = [3, 7], amount = 0" → "coins 3 and 7, amount 0".
 * One assignment in a sentence that is not an input is a statement: "If n = 10^5, …" → "If n is
 * 10 to the power of 5, …" (wave-6 check m3: without "is" the sentence had no verb).
 */
function plainWords(text: string): string {
  const found = [...text.matchAll(PLAIN_ASSIGNMENT)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
  const before = (at: number): string => text.slice(Math.max(0, at - 16), at);
  /** Joined by a bare "and" under "if / when …": two conditions, each a statement. */
  const conditions = (i: number): boolean => {
    let k = i;
    while (k > 0 && /^\s*and\s+$/.test(text.slice(found[k - 1]?.end ?? 0, found[k]?.at ?? 0))) k -= 1;
    return CONDITION.test(before(found[k]?.at ?? 0));
  };
  const listed = (at: number): boolean => {
    const i = found.findIndex((f) => f.at === at);
    const prev = found[i - 1];
    const next = found[i + 1];
    const cur = found[i];
    if (!cur) return true;
    const gap = (a: { end: number }, b: { at: number }): boolean =>
      LIST_GAP.test(text.slice(a.end, b.at)) && !(/^\s*and\s+$/.test(text.slice(a.end, b.at)) && conditions(i));
    if (prev && gap(prev, cur)) return true;
    if (next && gap(cur, next)) return true;
    return INPUT_WORD.test(before(cur.at).slice(-12));
  };
  const verb = (at: number): string => {
    if (SET_WORD.test(before(at))) return 'to ';
    if (LET_WORD.test(before(at))) return 'be ';
    return listed(at) ? '' : 'is ';
  };
  return text
    .replace(PLAIN_ASSIGNMENT, (_m, name: string, value: string, at: number) => `${nameWords(name)} ${verb(at)}${valueWords(value)}`)
    // A big-O outside backticks (a cloud reply): "O(n^2)" → "O of n squared" (session-review m3).
    .replace(/\bO\((?:[^()\n]|\([^()\n]*\))*\)/g, (bigO) => spokenCode(bigO));
}

/**
 * The text the speaker gets for a transcript line: every backtick span read as its spoken form,
 * test inputs outside spans read as words, and no backtick left (fixwave decision 2, wave 4
 * decision 6). "Line 10 is `dp[i] = …`" reads "Line 10 sets dp of i to …".
 */
export function spokenText(text: string): string {
  const withLines = text.replace(/\b(line \d+) is `([^`]*)`/gi, (whole, line: string, code: string) => {
    const assigned = assignment(code);
    if (assigned) return `${line} sets ${assigned[0]} to ${assigned[1]}`;
    if (KEYWORD_START.test(code.trim())) return `${line} says ${spokenCode(code)}`;
    return whole;
  });
  return withLines.split(/(`[^`]*`)/).map((part) => (/^`[^`]*`$/.test(part) ? spokenCode(part.slice(1, -1)) : plainWords(part)))
    .join('').replace(/`/g, '');
}
