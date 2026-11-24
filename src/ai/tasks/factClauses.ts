// One bank fact often packs several limits into one sentence ("at most 12 coin values, each at
// most 10,000, and the amount is at most 20,000"). Read back whole, it answers a question nobody
// asked and sounds like a lecture (verify-acceptance m3). These helpers keep only the clause the
// question is about.

import { asSentence, contentStems, flat, sentences } from '../text';

// A clause after ", and" is cut off only when it has its own subject. "and they can be negative"
// leans on the clause before it and would mean nothing alone.
const OWN_SUBJECT = /,\s+and\s+(?=(?:the|every|each|all|a|an)\s)/i;
const QUESTION_WORD = /\b(?:what|how|which|when|where|who|whether)\b/;
// Every clause with a number is a limit, so a word that asks for a limit names all of them at
// once ("the maximum of the amount": "amount" picks the clause, "maximum" does not).
const LIMIT_WORDS = new Set(contentStems(
  'max maximum min minimum most least limit limits bound bounded upper lower large larger largest big bigger biggest greatest small smaller smallest long longer many much size range constraint high highest low lowest',
));
// The bank's facts say these in one word; candidates ask with the other ("can a value be
// negative" is answered by "is a positive integer").
const SAME_MEANING: Record<string, string> = Object.fromEntries(
  [['negative', 'positive'], ['zero', 'positive'], ['unique', 'distinct'], ['different', 'distinct'], ['duplicate', 'duplicates'], ['repeated', 'distinct']]
    .map(([from, to]) => [contentStems(from!)[0]!, contentStems(to!)[0]!]),
);
// Words that frame a question without naming a part of the fact.
const ASKING_WORDS = new Set(contentStems('tell know ask wonder mean need make get say want think sure okay guess possible allowed'));

/**
 * The part of a turn that asks. Candidates often restate what they already know before the
 * question ("so there are at most 12 coins, and what is the maximum of the amount"); the restated
 * part must not pull its clause back into the answer.
 */
function askedPart(question: string): string {
  const q = flat(question);
  const hit = QUESTION_WORD.exec(q);
  return hit ? q.slice(hit.index) : q;
}

function clausesOf(fact: string): string[] {
  // Separate sentences each stand alone already; a later one often says "it" about the first.
  if (sentences(fact).length !== 1) return [fact];
  return fact.split(OWN_SUBJECT).map((part) => part.trim()).filter(Boolean);
}

// "how many X": a question for one count. "how many times" asks something else.
const HOW_MANY = /^how many\s+(?!times\b)([a-z]+)/;
// A number followed by a noun ("12 coin values") counts things; "at most 10,000," and
// "at most 20,000." are values.
const COUNT = /\b\d[\d,]*\s+(?!(?:and|or|to)\b)[a-z]/i;
// Only a comma with a space after it ends the count's part; "1,000" is one number (wave 5 review
// MAJOR-1: the cut inside it said "t at most 1").
const PART_END = /,\s/;
// Words that ask about each item's size, which the tail after the count says ("how many digits can
// each number have": "each between minus 10,000 and 10,000"). "each" is a stop word, so it is read raw.
const ITEM_SIZE = new Set(contentStems('digit digits bit bits byte bytes value values height tall money worth weight'));

/**
 * Wave 4, N9: "how many coins will it have" gets the count clause alone ("There are at most 12
 * coin values."), not the size of each coin and the amount too. The asked noun may be misheard
 * ("how many consent"): only one clause of the fact counts things, so that is the one asked about,
 * unless the noun is named by another clause ("how many amounts").
 */
function countAnswer(question: string, fact: string): string | null {
  if (sentences(fact).length !== 1) return null;
  const asked = askedPart(question);
  const hit = HOW_MANY.exec(asked);
  // A second question ("… and how big is the amount") or another limit word asks for more.
  if (!hit || QUESTION_WORD.test(asked.slice(hit[0].length))) return null;
  const otherLimits = contentStems(asked.slice(hit[0].length)).filter((w) => LIMIT_WORDS.has(w));
  if (otherLimits.length > 0) return null;
  const clauses = fact.split(OWN_SUBJECT).map((part) => part.trim()).filter(Boolean);
  const counting = clauses.filter((clause) => COUNT.test(clause));
  const only = counting[0];
  if (counting.length !== 1 || only === undefined) return null;
  const noun = contentStems(hit[1] ?? '')[0];
  if (noun && !contentStems(only).includes(noun) && clauses.some((clause) => contentStems(clause).includes(noun))) return null;
  // Cut what follows the count in the same clause (", each at most 10,000").
  const at = COUNT.exec(only)!.index;
  const cut = PART_END.exec(only.slice(at));
  if (!cut) return asSentence(only);
  const head = only.slice(0, at + cut.index);
  // A question about each item's size is answered by the tail, so the tail stays.
  const headStems = new Set(contentStems(head));
  const asksItem = /\beach\b/.test(asked) || contentStems(asked).some((w) => ITEM_SIZE.has(w) && !headStems.has(w));
  return asSentence(asksItem ? only : head);
}

/**
 * The clauses of `fact` the question names, as sentences; the whole fact when the question names
 * none of them apart from the others, or all of them.
 */
export function narrowFact(question: string, fact: string): string {
  const count = countAnswer(question, fact);
  if (count !== null) return count;
  const clauses = clausesOf(fact);
  if (clauses.length < 2) return fact;
  const said = contentStems(askedPart(question)).filter((w) => !ASKING_WORDS.has(w));
  const clauseStems = clauses.map((clause) => {
    const stems = new Set(contentStems(clause));
    if (/\d/.test(clause)) for (const w of LIMIT_WORDS) stems.add(w);
    return stems;
  });
  const inSome = (w: string): boolean => clauseStems.some((set) => set.has(w));
  // The fact's own word wins; the other wording is a fallback for a word no clause has.
  const asked = said.map((w) => (inSome(w) ? w : SAME_MEANING[w] ?? w));
  // A word in no clause ("twice", "appear") means the question is about something the
  // clauses say in other words. Which one is unknown, so the whole fact answers it: a clause picked
  // by its subject alone ("coin") can be the half that does not answer (review MAJOR-1).
  if (!asked.every(inSome)) return fact;
  // A word every clause shares ("value" in both halves) cannot tell them apart.
  const telling = asked.filter((w) => !clauseStems.every((set) => set.has(w)));
  const kept = clauses.filter((_, i) => telling.some((w) => clauseStems[i]?.has(w)));
  if (kept.length === 0 || kept.length === clauses.length) return fact;
  return kept.map(asSentence).join(' ');
}
