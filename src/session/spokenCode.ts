// What the interviewer's voice says for a line that quotes code (wave 4, decision 6). The transcript
// keeps the code as written; read aloud, symbols are noise or misread ("dp bracket i minus value
// bracket plus one"). Each backtick span gets a spoken form a non-native listener can follow:
// `dp[i - value] + 1` → "dp of i minus value, plus 1". Pure, no I/O.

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
  '//': 'divided by',
  '+': 'plus',
  '-': 'minus',
  '*': 'times',
  '/': 'divided by',
  '%': 'mod',
  '=': 'is set to',
};

const ARITHMETIC: ReadonlySet<string> = new Set(['+', '-', '*', '/', '//', '%', '**']);

const TOKEN = /\s+|==|!=|<=|>=|\+=|-=|\*=|\/=|->|\*\*|\/\/|[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|'[^']*'|"[^"]*"|[\s\S]/g;

/** Names that read better as words than as letters. */
const NAMES: Readonly<Record<string, string>> = { len: 'the length of', inf: 'infinity' };

type Kind = 'value' | 'close' | 'op' | 'open' | 'start';

function nameWords(name: string): string {
  return name.replace(/_+/g, ' ').trim();
}

/** The spoken form of one piece of code (the inside of a backtick span). */
export function spokenCode(code: string): string {
  const tokens: string[] = code.trim().match(TOKEN) ?? [];
  const out: string[] = [];
  /** What came before, for "dp[" (of) versus "[" (a list) and the comma after a closed group. */
  let prev: Kind = 'start';
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i] ?? '';
    if (/^\s+$/.test(token)) continue;
    const next = tokens.slice(i + 1).find((t) => t.trim() !== '') ?? '';
    if (/^[A-Za-z_]/.test(token)) {
      if (token === 'len' && next === '(') {
        out.push(NAMES.len ?? token);
        i = tokens.indexOf('(', i);
        prev = 'open';
        continue;
      }
      const spoken = NAMES[token] ?? nameWords(token);
      if (spoken !== '') out.push(spoken);
      prev = 'value';
      continue;
    }
    if (/^\d/.test(token)) {
      out.push(token);
      prev = 'value';
      continue;
    }
    if (/^['"]/.test(token)) {
      const inner = token.slice(1, -1);
      out.push(NAMES[inner] ?? nameWords(inner));
      prev = 'value';
      continue;
    }
    if (token === '[' || token === '(') {
      const afterValue = prev === 'value' || prev === 'close';
      if (token === '[' && next === ']') {
        out.push(afterValue ? 'of nothing' : 'an empty list');
        i = tokens.indexOf(']', i);
        prev = 'close';
        continue;
      }
      if (afterValue) out.push('of');
      else if (token === '[') out.push('a list of');
      prev = 'open';
      continue;
    }
    if (token === ']' || token === ')') {
      prev = 'close';
      continue;
    }
    if (token === ',') {
      out.push(',');
      prev = 'op';
      continue;
    }
    if (token === ':') {
      // A trailing colon ends a Python header: nothing to say. Inside, it separates (type hints, slices).
      if (next !== '') out.push(',');
      prev = 'op';
      continue;
    }
    if (token === '.') {
      out.push('dot');
      prev = 'op';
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
    // Anything else (#, @, braces, backslashes) is not worth saying.
  }
  return tidy(out.join(' '));
}

function tidy(text: string): string {
  return text
    .replace(/\s+,/g, ',')
    .replace(/,(\s*,)+/g, ',')
    .replace(/^,\s*|,\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The text the speaker gets for a transcript line: every backtick span read as its spoken form,
 * and no backtick left (fixwave decision 2, wave 4 decision 6).
 */
export function spokenText(text: string): string {
  return text.replace(/`([^`]*)`/g, (_m, code: string) => spokenCode(code)).replace(/`/g, '');
}
