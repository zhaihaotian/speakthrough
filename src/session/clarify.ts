// What the interviewer may and may not say when it answers a clarifying question. Pure.
//
// The facts come from the problem's hidden notes. The `avoid` list is the other half: an answer
// must never confirm, deny or name the approach ("Should I use a sliding window?" gets "What do
// you think?", never "Yes"). The AI layer applies this rule first; `safeAnswer` applies it again
// on the way out, because the real run showed that leak, and it must never reach the candidate.

import type { Problem, TaskIO } from '@/contracts';

type ClarifyIn = TaskIO['answerClarification']['in'];

/** What the interviewer says instead of confirming or denying an idea. */
export const DEFLECTION = 'What do you think? Walk me through your reasoning.';

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** True when `term` occurs in `text` as whole words (a plural counts), both already normalized. */
function hasTerm(text: string, term: string): boolean {
  if (term === '') return false;
  const padded = ` ${text} `;
  return padded.includes(` ${term} `) || padded.includes(` ${term}s `) || padded.includes(` ${term}es `);
}

export function clarificationFacts(problem: Problem): ClarifyIn['facts'] {
  return problem.hidden.constraints.map(({ fact, keywords }) => ({ fact, keywords: [...keywords] }));
}

/**
 * Well-known technique words, whatever the problem. A model asked about one problem can still
 * name a technique its notes do not list ("a trie would be overkill"), and that is a hint too.
 */
const TECHNIQUES: readonly string[] = [
  'brute force', 'nested loop', 'sliding window', 'two pointers', 'two pointer', 'hash map', 'hashmap',
  'hash set', 'hash table', 'dictionary', 'binary search', 'dynamic programming', 'memoization',
  'recursion', 'backtracking', 'greedy', 'prefix sum', 'heap', 'priority queue', 'stack', 'queue',
  'deque', 'bfs', 'dfs', 'breadth first', 'depth first', 'union find', 'trie', 'topological sort',
  'monotonic stack', 'kadane',
];

// A question that asks for a verdict on the candidate's own idea. "Can I use extra memory?" is
// not one: that is a rule of the interview, and it gets an answer.
const APPROVAL: readonly RegExp[] = [
  /\b(?:should|shall) (?:i|we) (?:use|try|apply|go with|pick|choose|start with|do it with|solve it with)\b/,
  /\b(?:am i|are we) (?:on the right track|going (?:in )?the right (?:way|direction))\b/,
  /\b(?:would|will|could|does|can) (?:\S+ ){0,6}(?:work|help)\b/,
  // Not "is it ok to assume …" or "is that fine if I …": those ask about the rules.
  /\bis (?:this|that|my \S+) (?:the )?(?:right|correct|ok|okay|fine|good|best|optimal|efficient|fast enough|a good)\b(?! to assume| if\b)/,
  /\bis there (?:a|any) (?:better|faster|more efficient|smarter|simpler) (?:way|approach|solution|idea)\b/,
  /\b(?:does|do) (?:this|that|it) (?:sound|look) (?:right|good|ok|okay|correct|fine)\b/,
  /\bwhat(?: is|'s)? (?:the )?(?:best|optimal|right|intended|expected) (?:approach|way|solution|algorithm|data structure)\b/,
];

// An answer that starts by giving a verdict: "Yes, …", "No, …", "That would work."
const VERDICT = /^(?:yes|yeah|yep|yup|no|nope|nah|sure|correct|right|exactly|absolutely|definitely|certainly|of course|indeed|not really|not quite|probably|i think so|i don t think so|i would|i wouldn t|good idea|great idea|good question|sounds good|that (?:would|will|could|should|might|works|sounds)|it (?:would|will|could|should|might|works)|that s (?:right|correct|fine|ok|okay|a good|a great|good|great|the right|optimal|not)|this (?:would|will|works))\b/;

// A verdict anywhere in the answer: "A set would work fine here.", "… is a good choice."
const EVALUATES = /\b(?:would|will|could|should|might|does|do|can) (?:not |also )?(?:work|help)\b|\bworks\b|\b(?:good|great|fine|nice|smart|reasonable|valid|bad|poor) (?:idea|choice|approach|plan|start|way|option|call)\b|\bon the right track\b|\bon track\b|\b(?:optimal|suitable|appropriate|efficient enough|the right approach|the best approach|recommend|you could|you should|you can try|i d suggest|i would suggest|makes sense)\b/;

/** Everything a problem already says out loud, so its own words never count as a hint. */
function openText(problem: Problem): string {
  return normalize([
    problem.title, problem.statement, problem.spoken,
    ...problem.examples.flatMap((e) => [e.input, e.output, e.explain ?? '']),
    ...problem.hidden.constraints.flatMap((c) => [c.fact, ...c.keywords]),
  ].join(' \n '));
}

function collect(raws: readonly unknown[], open: string, into: { seen: Set<string>; out: string[] }): void {
  for (const raw of raws) {
    if (typeof raw !== 'string') continue;
    const term = normalize(raw);
    if (term.length < 2 || into.seen.has(term) || hasTerm(open, term)) continue;
    into.seen.add(term);
    into.out.push(raw.trim().toLowerCase());
  }
}

/**
 * Approach names and their technique keywords from the hidden notes. A term that the problem
 * itself already uses (its title, statement, spoken version, examples or constraint facts) or that
 * a clarifying question is expected to contain (constraint keywords) is left out: "Is the array
 * sorted?" must still get its answer when the statement says "sorted".
 */
export function avoidTerms(problem: Problem): string[] {
  const open = openText(problem);
  const acc = { seen: new Set<string>(), out: [] as string[] };
  for (const approach of problem.hidden.approaches) collect([approach.name, ...approach.keywords], open, acc);
  return acc.out;
}

/**
 * What an interviewer line must not name unless its prewritten version does: the avoid list plus
 * the well-known technique words, minus what the problem itself says.
 */
export function guardTerms(problem: Problem): string[] {
  const open = openText(problem);
  const acc = { seen: new Set<string>(), out: [] as string[] };
  for (const approach of problem.hidden.approaches) collect([approach.name, ...approach.keywords], open, acc);
  collect(TECHNIQUES, open, acc);
  return acc.out;
}

/**
 * Terms that make a question one about the approach: the approaches' names and the well-known
 * technique words. (Not every keyword: "Do I return every substring?" asks about the output.)
 */
function techniqueNames(problem: Problem): string[] {
  const open = openText(problem);
  const acc = { seen: new Set<string>(), out: [] as string[] };
  collect(problem.hidden.approaches.map((a) => a.name), open, acc);
  collect(TECHNIQUES, open, acc);
  return acc.out;
}

/** The avoid-list terms a text names. */
export function namedTerms(text: string, avoid: readonly string[]): string[] {
  const said = normalize(text);
  return avoid.filter((term) => hasTerm(said, normalize(term)));
}

/** True when the text names anything on the avoid list. */
export function leaksApproach(text: string, avoid: readonly string[]): boolean {
  return namedTerms(text, avoid).length > 0;
}

/**
 * True when a rewording names a technique that the line it replaces does not: a model asked to
 * reword "Can you do better?" must not answer "Have you tried a sliding window?". A hint whose
 * rung already names the technique may keep naming it.
 */
export function addsTechnique(reworded: string, canonical: string, avoid: readonly string[]): boolean {
  const allowed = new Set(namedTerms(canonical, avoid));
  return namedTerms(reworded, avoid).some((term) => !allowed.has(term));
}

/** True when the question asks for a verdict on an idea or names a technique. */
export function asksAboutApproach(question: string, problem: Problem): boolean {
  const said = normalize(question);
  const raw = question.toLowerCase().replace(/[‘’]/g, "'");
  if (APPROVAL.some((re) => re.test(raw) || re.test(said))) return true;
  return techniqueNames(problem).some((term) => hasTerm(said, normalize(term)));
}

/** True when an answer gives a verdict: it opens with yes or no, or says that something works. */
export function givesVerdict(answer: string): boolean {
  const said = normalize(answer);
  return VERDICT.test(said) || EVALUATES.test(said);
}

/**
 * The answer the candidate may hear, or null when it must be replaced by DEFLECTION: it names a
 * technique, or it gives a verdict on a question about the approach.
 */
export function safeAnswer(question: string, answer: string, problem: Problem, terms: readonly string[]): string | null {
  if (leaksApproach(answer, terms)) return null;
  if (givesVerdict(answer) && asksAboutApproach(question, problem)) return null;
  return answer;
}
