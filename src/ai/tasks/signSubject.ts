// "Can X be zero / negative" asks about X. Before the wave 6 review, any fact that said "positive"
// answered it, so "is zero a valid amount" got "Every coin value is a positive integer": wrong
// information about the amount, which is a hidden test (wave 6 review M2). The sign concepts now
// apply only to facts about the thing the question names.

import { contentStems, flat, sentences } from '../text';

// The verb that ends a fact's subject: "Every coin value | is a positive integer".
const SUBJECT_END = /\b(?:is|are|can|has|have|must|will|holds?|contains?|comes?|may)\b/;
// Words of the sign question itself; they name no subject.
const SIGN_WORDS = new Set(contentStems('zero negative positive minus valid allowed possible'));
// "Can the answer be zero": the returned value. A fact that says what to return is about it.
const ASKS_ANSWER = /\b(?:answer|result|output|return|returned)\b/;
const SAYS_RETURN = /\breturn\b/;

/** A bank keyword such as "negative" or "positive" says nothing about what is negative. */
export function signOnly(keyword: string): boolean {
  const words = contentStems(keyword);
  return words.length > 0 && words.every((w) => SIGN_WORDS.has(w));
}

/** The stems of a fact's subject: the words before its first verb. "There are …" has none. */
export function factSubject(fact: string): string[] {
  const first = flat(sentences(fact)[0] ?? fact);
  const end = SUBJECT_END.exec(first);
  return contentStems(end ? first.slice(0, end.index) : first).filter((w) => w !== 'there');
}

export const SAYS_SIGN = /\b(?:negative|positive|zero)\b/;

/**
 * Which facts a sign concept may score. Null means all of them, as before: the question names no
 * subject the facts know ("can it be zero"), or no fact about that subject speaks of signs
 * ("can a house have zero money" is still answered by "every amount is non-negative").
 */
export function signFactFilter(question: string, facts: readonly string[]): ((fact: string) => boolean) | null {
  const q = flat(question);
  const known = new Set(facts.flatMap(factSubject));
  const named = contentStems(q).filter((w) => !SIGN_WORDS.has(w) && known.has(w));
  const asksAnswer = ASKS_ANSWER.test(q);
  if (named.length === 0 && !asksAnswer) return null;
  const about = (fact: string): boolean => factSubject(fact).some((w) => named.includes(w)) || (asksAnswer && SAYS_RETURN.test(flat(fact)));
  return facts.some((fact) => about(fact) && SAYS_SIGN.test(flat(fact))) ? about : null;
}
