// A spoken question has no question mark (wave 8, lead decision 7; verify M2). The recogniser
// writes "can coins repeat", and the typed "Can coins repeat?" was a question only because of its
// "?". This reads the word order instead: an auxiliary at the start of the turn followed by a noun
// phrase that is its subject. The same words then give the same category typed or spoken.
//
// The costly mistake is the other way: a statement whose subject was dropped in speech ("can do it
// with a table", "is one too short", "should be fine") must stay a statement, or the interviewer
// answers a question nobody asked. So the subject has to look like a noun by its shape (a
// determiner in front, a plural, or a word followed by the verb or predicate a question would
// have), never just "any word after the auxiliary".

const MODAL = new Set(['can', 'could', 'do', 'did', 'will', 'would', 'should', 'may']);
const COPULA = new Set(['is', 'are']);

// With one of these in front, what follows is a noun phrase.
const DETERMINER = new Set(['the', 'a', 'an', 'each', 'every', 'all', 'any', 'some', 'these', 'those', 'my', 'our', 'both', 'no']);

// Words that are not a subject: verbs a candidate says after a dropped "I" or "it" ("can do it",
// "should be fine", "are going to loop"), adverbs, and sentence glue.
const NOT_SUBJECT = new Set((
  'be do have get go use make try take put keep add sort loop iterate return start begin write code run check '
  + 'just also not only really probably actually basically maybe still always never even then so too very kind '
  + 'going gonna gotta like it this that there they we you i he she one zero two three four five six seven eight nine ten'
).split(' '));

// Number words may name an input value ("is zero allowed"), but only with a real predicate after
// them: "is one too short" is a dropped "it is".
const NUMBER = new Set(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']);

// What a question about the input says of its subject. A closed list on purpose: any "-ed" word
// would also take "is n squared" (a complexity answer with "it" dropped) or "is dp updated"
// (narration) for a question, and the interviewer would deflect an answer to its own question.
const PREDICATE = new Set((
  'allowed possible valid sorted unique distinct positive negative empty guaranteed included repeated reused unlimited '
  + 'limited bounded fixed required needed ok okay fine integers integer different same counted considered given '
  + 'nonnegative non zero null none ordered specified defined signed restricted supported expected provided'
).split(' '));

// Verbs that follow a singular bare subject after a modal: "can amount be zero", "does order matter".
const SINGULAR_VERB = new Set((
  'be have need matter count contain include mean repeat change exist appear fit start end come'
).split(' '));

// After the subject, these words mean the turn is a statement that lost its subject.
const STATEMENT_NEXT = new Set((
  'too because so and then of times plus minus more less than or but if when which that to it this'
).split(' '));

// A plural noun ends in -s; these do too and are not nouns.
const NOT_PLURAL = new Set(['is', 'was', 'has', 'does', 'this', 'its', 'thus', 'plus', 'less', 'always', 'sometimes', 'perhaps', 'us', 'yes', 'as', 'unless', 'whereas', 'minus']);

const isPlural = (w: string): boolean => w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !NOT_PLURAL.has(w);
const isWord = (w: string | undefined): w is string => w !== undefined && /^[a-z]+$/.test(w);

/**
 * True when flat text (lowercase, no punctuation, lead-ins already removed) opens with an
 * auxiliary and the noun phrase it asks about: "can coins repeat", "do coins repeat", "are the
 * coins sorted", "is zero allowed", "can amount be zero". False for "can do it with a table",
 * "is one too short", "should be fine".
 */
export function opensWithInvertedSubject(f: string): boolean {
  const ws = f.split(' ').filter(Boolean);
  const aux = ws[0];
  if (aux === undefined || (!MODAL.has(aux) && !COPULA.has(aux) && aux !== 'does')) return false;
  const head = ws[1];
  if (!isWord(head)) return false;
  // "are the coins sorted", "can each coin be used twice": the determiner makes it a subject.
  if (DETERMINER.has(head)) return isWord(ws[2]) && !NOT_SUBJECT.has(ws[2]);
  const next = ws[2];
  if (!isWord(next) || STATEMENT_NEXT.has(next)) return false;
  if (NUMBER.has(head)) return COPULA.has(aux) && (PREDICATE.has(next) || next === 'a' || next === 'an');
  if (NOT_SUBJECT.has(head)) return false;
  if (COPULA.has(aux)) {
    // "are coins unique", "are negative numbers allowed", "is empty input allowed", "is coin value unlimited".
    if (aux === 'are' && isPlural(head)) return true;
    const pred = ws.slice(2, 4);
    return pred.some((w) => PREDICATE.has(w)) || next === 'a' || next === 'an';
  }
  // A modal or "do"/"does"/"did": a plural subject ("can coins repeat", "do duplicates count"), or
  // a singular one followed by its verb ("can amount be zero", "does order matter").
  if (isPlural(head)) return !DETERMINER.has(next);
  return SINGULAR_VERB.has(next) || (isWord(ws[3]) && (isPlural(next) || PREDICATE.has(next)) && SINGULAR_VERB.has(ws[3]));
}
