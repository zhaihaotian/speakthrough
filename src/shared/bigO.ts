// Canonical big-O strings, so complexities from the problem bank, the classifier and the cloud
// review can be compared. Canonical form examples: O(1), O(log n), O(n), O(n log n), O(n^2),
// O(n*m), O(n+m), O(2^n), O(n!), O(sqrt(n)), O(n*k log k).

const WORDS: [RegExp, string][] = [
  [/\bconstant\b/, 'O(1)'],
  [/\blogarithmic\b/, 'O(log n)'],
  [/\blinearithmic\b/, 'O(n log n)'],
  [/\blinear\b/, 'O(n)'],
  [/\bquadratic\b/, 'O(n^2)'],
  [/\bcubic\b/, 'O(n^3)'],
  [/\bexponential\b/, 'O(2^n)'],
  [/\bfactorial\b/, 'O(n!)'],
];

/**
 * A run of 3+ letters is a word ("amount", "coins"), not a product of one-letter variables: read
 * as letters it became O(a*m*n*o*t*u) (wave 4, N4). Two letters stay a product ("nm", "nk").
 */
const WORD_FACTOR = /^[a-z]{3,}$/;

function canonTerm(term: string): string | null {
  // term has no '+'. Split a product into factors, e.g. "nlogn" → ["n", "log n"].
  let t = term.replace(/\s+/g, '');
  t = t.replace(/log\(?([a-z])\)?/g, '*log $1*').replace(/sqrt\(?([a-z])\)?/g, '*sqrt($1)*');
  t = t.replace(/\*+/g, '*').replace(/^\*|\*$/g, '');
  const raw = t.split('*').filter(Boolean);
  const factors: string[] = [];
  for (const f of raw) {
    if (/^log [a-z]$/.test(f) || /^sqrt\([a-z]\)$/.test(f)) { factors.push(f); continue; }
    if (WORD_FACTOR.test(f)) return null;
    // Split runs of single-letter variables with optional powers: "nm" → n, m; "n^2" stays.
    const parts = f.match(/[a-z](\^\d+|!)?|\d+(\^[a-z])?/g);
    if (!parts || parts.join('') !== f) { factors.push(f); continue; }
    factors.push(...parts);
  }
  const plain = factors.filter((f) => !f.startsWith('log ') && !f.startsWith('sqrt')).sort();
  const sqrt = factors.filter((f) => f.startsWith('sqrt')).sort();
  const logs = factors.filter((f) => f.startsWith('log ')).sort();
  // Merge equal plain factors into powers: n*n → n^2.
  const merged: string[] = [];
  for (const f of plain) {
    const last = merged[merged.length - 1];
    const base = (s: string) => s.replace(/\^\d+$/, '');
    const pow = (s: string) => { const m = /\^(\d+)$/.exec(s); return m ? Number(m[1]) : 1; };
    if (last !== undefined && /^[a-z](\^\d+)?$/.test(f) && /^[a-z](\^\d+)?$/.test(last) && base(last) === base(f)) {
      merged[merged.length - 1] = `${base(f)}^${pow(last) + pow(f)}`;
    } else merged.push(f);
  }
  const head = [...merged, ...sqrt].join('*');
  const tail = logs.join(' ');
  if (head && tail) return `${head} ${tail}`;
  return head || tail || '1';
}

/** Returns the canonical form, or null when the text contains no recognisable complexity. */
export function normalizeBigO(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.toLowerCase().trim();
  for (const [re, canon] of WORDS) if (re.test(s) && !/o\s*\(/.test(s)) return canon;
  s = s.replace(/²/g, '^2').replace(/³/g, '^3').replace(/[·×⋅]/g, '*').replace(/\*\*/g, '^');
  s = s.replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\btimes\b/g, '*').replace(/\bplus\b/g, '+');
  s = s.replace(/\b(big[\s-]*)?o\s+of\s+/g, 'o(').replace(/\border\s+(of\s+)?/g, 'o(');
  const m = /o\s*\(\s*(.+)$/.exec(s);
  if (!m) return null;
  let inner = m[1] ?? '';
  // Cut at the matching close paren if there is one; otherwise at the first clause break.
  let depth = 1; let end = inner.length;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth === 0) { end = i; break; } }
  }
  inner = inner.slice(0, end);
  if (depth !== 0) inner = (inner.split(/[,.;]|\b(?:time|space|and|for|because|where|in|so)\b/)[0] ?? '');
  inner = inner.replace(/\s*\^\s*/g, '^').trim();
  if (!inner || inner.length > 24 || !/^[a-z0-9+*^!() ]+$/.test(inner)) return null;
  const canon = inner.split('+').map((t) => canonTerm(t));
  // A word factor: no canonical form; callers keep the candidate's own words.
  if (canon.some((t) => t === null)) return null;
  const terms = (canon as string[]).filter(Boolean).sort();
  if (terms.length === 0) return null;
  return `O(${terms.join('+')})`;
}

/** Same complexity after normalising both sides. */
export function sameBigO(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeBigO(a); const y = normalizeBigO(b);
  return x !== null && x === y;
}

const RANK = ['O(1)', 'O(log n)', 'O(sqrt(n))', 'O(n)', 'O(n log n)', 'O(n^2)', 'O(n^2 log n)', 'O(n^3)', 'O(2^n)', 'O(n!)'];

/** Growth class with every variable renamed to n: O(k) → O(n), O(n*m) → O(n^2), O(n+m) → O(n). */
export function bigOClass(raw: string | null | undefined): string | null {
  const c = normalizeBigO(raw);
  if (!c) return null;
  const renamed = c.replace(/sqrt\([a-z]\)/g, 'sqrt(#)').replace(/log [a-z]/g, 'log #')
    .replace(/(?<![a-z])[a-z](?![a-z(])/g, 'n').replace(/#/g, 'n');
  const again = normalizeBigO(renamed);
  if (!again) return null;
  const terms = again.slice(2, -1).split('+').map((t) => `O(${t})`);
  let best: string | null = null; let bestRank = -1;
  for (const t of terms) {
    const r = RANK.indexOf(t);
    if (r < 0) return terms.length === 1 ? t : null;
    if (r > bestRank) { bestRank = r; best = t; }
  }
  return best;
}

/**
 * Compares growth classes: negative when a grows slower than b, 0 when the same class,
 * positive when faster, null when either side is unknown.
 */
export function compareBigO(a: string | null | undefined, b: string | null | undefined): number | null {
  const x = RANK.indexOf(bigOClass(a) ?? ''); const y = RANK.indexOf(bigOClass(b) ?? '');
  if (x < 0 || y < 0) return null;
  return x - y;
}
