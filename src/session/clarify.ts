// What the interviewer may and may not say when it answers a clarifying question. Pure.
//
// The facts come from the problem's hidden notes. The `avoid` list is the other half: an answer
// must never confirm, deny or name the approach ("Should I use a sliding window?" gets "What do
// you think?", never "Yes"). The AI layer applies this list first; `leaksApproach` is the same
// check again on the way out, because that leak must never reach the candidate.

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
 * Approach names and their technique keywords from the hidden notes. A term that the problem
 * itself already uses (its title, statement, spoken version, examples or constraint facts) or that
 * a clarifying question is expected to contain (constraint keywords) is left out: "Is the array
 * sorted?" must still get its answer when the statement says "sorted".
 */
export function avoidTerms(problem: Problem): string[] {
  const { constraints, approaches } = problem.hidden;
  const open = normalize([
    problem.title, problem.statement, problem.spoken,
    ...problem.examples.flatMap((e) => [e.input, e.output, e.explain ?? '']),
    ...constraints.flatMap((c) => [c.fact, ...c.keywords]),
  ].join(' \n '));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const approach of approaches) {
    for (const raw of [approach.name, ...approach.keywords]) {
      if (typeof raw !== 'string') continue;
      const term = normalize(raw);
      if (term.length < 2 || seen.has(term) || hasTerm(open, term)) continue;
      seen.add(term);
      out.push(raw.trim().toLowerCase());
    }
  }
  return out;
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
