// Small text helpers shared by the deterministic parts of the AI layer (prefilters, rule
// fallbacks, output guards). Input is English that went through speech recognition: punctuation
// and capitals are unreliable, so most matching runs on a flattened form.

/** Lowercase, straight apostrophes, everything except letters, digits and apostrophes → one space. */
export function flat(text: string): string {
  return text.toLowerCase().replace(/[‘’`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function words(text: string): string[] {
  const f = flat(text);
  return f ? f.split(' ') : [];
}

/** A light stemmer so "jumps back" matches the keyword "jump back". Not linguistics: just consistent. */
export function stem(word: string): string {
  let w = word.replace(/'s$/, '').replace(/'/g, '');
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

export function stems(text: string): string[] {
  return words(text).map(stem);
}

/** True when the phrase's stems appear next to each other, in order, in `haystack` (already stemmed). */
export function hasPhrase(haystack: readonly string[], phrase: string): boolean {
  const needle = stems(phrase);
  if (needle.length === 0 || needle.length > haystack.length) return false;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    let hit = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) { hit = false; break; }
    }
    if (hit) return true;
  }
  return false;
}

const STOPWORDS = new Set((
  'a an the and or but if then so of to in on at for with by from as is are was were be been being am do does did '
  + 'can could should would will shall may might must have has had i me my we our us you your it its this that these those '
  + 'there here what which who whom how why when where not no yes any some all each every just only also very really '
  + 'about into than too up down out over under again once more most less such other like get got go goes going '
  + 'need needs want wants make makes let lets say says said mean means okay ok um uh hmm well please sorry thanks thank '
  + 'question assume assuming'
).split(' '));

/** Stemmed words that carry meaning, without duplicates. */
export function contentStems(text: string): string[] {
  const out = new Set<string>();
  for (const w of words(text)) {
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    out.add(stem(w));
  }
  return [...out];
}

/** Splits on sentence punctuation. Unpunctuated speech is one sentence. */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

export function countSentences(text: string): number {
  return sentences(text).length;
}

/** At most `max` sentences from the start. */
export function firstSentences(text: string, max: number): string {
  return sentences(text).slice(0, max).join(' ');
}

/** "the answer" → "The answer." */
export function asSentence(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const capital = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…"”')\]]$/.test(capital) ? capital : `${capital}.`;
}

/** Letters and digits only, lowercase: for "is this the same text, ignoring punctuation". */
export function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// Technique and data-structure names. An interviewer line reworded by a model must not contain
// one of these unless the canonical line already does: naming a technique is a hint.
export const TECHNIQUE_NAMES: readonly string[] = [
  'sliding window', 'two pointers', 'two pointer', 'hash map', 'hashmap', 'hash table', 'hash set', 'hashset',
  'dictionary', 'heap', 'priority queue', 'stack', 'queue', 'deque', 'binary search', 'dynamic programming',
  'memoization', 'memoize', 'recursion', 'recursive', 'greedy', 'prefix sum', 'prefix sums', 'bfs', 'dfs',
  'breadth first', 'depth first', 'trie', 'linked list', 'bit manipulation', 'bitmask', 'xor', 'union find',
  'backtracking', 'divide and conquer', 'brute force', 'monotonic', 'topological', 'last seen', 'in place',
  'one pass', 'nested loop', 'nested loops',
];
// Everyday words that still point at a technique when an interviewer adds them to a line.
export const TECHNIQUE_WORDS: readonly string[] = [
  'window', 'pointer', 'pointers', 'hash', 'dict', 'map', 'set', 'sort', 'sorting', 'sorted', 'dp', 'memo', 'counter',
  'count', 'counts', 'frequency', 'index', 'indexes', 'indices', 'graph', 'tree', 'bucket', 'cache', 'array', 'matrix',
  'two passes', 'loop', 'lookup', 'complement', 'interval', 'intervals',
];

/**
 * The standard names for what the candidate said in other words, and for what their code shows,
 * appended to their text (lead, retest 2 replay: "it's a double pointer" is two pointers, the way
 * Chinese speakers say 双指针; a for loop inside a for loop is a nested loop). Without them the
 * interviewer's "two pointers" or "nested loop" counts as a technique named before them.
 */
export function techniqueAliases(said: string, code = ''): string {
  const out: string[] = [];
  if (/\b(?:double|dual|twin|left and right|left[- ]right|two side|both side)s?[- ]pointers?\b|\bpointers? (?:from|at|on) both (?:ends|sides)\b/i.test(said)) out.push('two pointers');
  if (/\btwo (?:for )?loops\b|\bdouble loops?\b|\b(?:loop|iterate|go|goes|going) (?:through|over)\b[^.?!]{0,40}\btwice\b|\bnested\b/i.test(said) || nestedLoop(code)) out.push('nested loop');
  if (/\b(?:check|try|enumerate|go through) (?:every|all|each) (?:pair|pairs|combination)/i.test(said)) out.push('brute force');
  return out.length > 0 ? `${said} \n ${out.join(' \n ')}` : said;
}

/** A for or while loop indented inside another one. */
function nestedLoop(code: string): boolean {
  const loops = code.split('\n').map((line) => /^(\s*)(?:for|while)\b/.exec(line)).filter((m): m is RegExpExecArray => m !== null).map((m) => (m[1] ?? '').length);
  return loops.some((indent, i) => loops.slice(0, i).some((outer) => outer < indent));
}

/**
 * Technique terms that appear in `candidate` but not in `allowed`. `strict` also counts the
 * everyday words; use it where falling back to a fixed line costs nothing.
 */
export function newTechniques(candidate: string, allowed: string, strict = false): string[] {
  const got = ` ${flat(candidate)} `;
  const base = ` ${flat(allowed)} `;
  const terms = strict ? [...TECHNIQUE_NAMES, ...TECHNIQUE_WORDS] : TECHNIQUE_NAMES;
  return terms.filter((term) => got.includes(` ${term} `) && !base.includes(` ${term} `));
}

/**
 * The terms that `text` uses and `notes` does not, matched as stemmed phrases so "sorting" and
 * "sorted" both name the term "sort". For hidden-note terms such as approach keywords.
 */
export function termsNamed(text: string, terms: readonly string[], notes = ''): string[] {
  const got = stems(text);
  if (got.length === 0) return [];
  const base = stems(notes);
  return terms.filter((term) => hasPhrase(got, term) && !hasPhrase(base, term));
}

/** Double-quoted literals, straight or curly: the exact inputs an interviewer line names. */
export function quotedLiterals(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"([^"]*)"|“([^”]*)”/g)) out.push(m[1] ?? m[2] ?? '');
  return out;
}

export function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));
}

/** True when the text talks about accent or pronunciation, which the English coach never does. */
export function mentionsAccent(text: string): boolean {
  return /\baccent|pronunciation|pronounc|mispronounc/i.test(text);
}
