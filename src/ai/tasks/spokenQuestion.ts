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
  + 'going gonna gotta like it this that there they we you i he she one zero two three four five six seven eight nine ten '
  + 'now already here'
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

// Wave 8c (verify M3): the words a candidate asks about an input or an output with "is/are … ?".
// With a short subject of any shape in front ("are duplicate coin values allowed", "is coin order
// important"), the predicate at the end makes the turn a question. Size words ("big", "short") are
// left out: "is one too short" is a dropped "it is".
const ASKED_PREDICATE = new Set([...PREDICATE, ...(
  'important correct right enough necessary optional acceptable permitted relevant inclusive exclusive nonempty '
  // Review M2: size and strictness, asked of an input ("are coin values small"). "is one too short"
  // stays a statement: "too" cannot stand in a subject.
  + 'small big large huge strict'
).split(' ')]);
// A noun after the predicate: "is zero coins a valid answer", "is zero a valid amount".
const PREDICATE_NOUN = new Set('answer answers input inputs value values amount amounts case cases output result number numbers option solution integers'.split(' '));
// Said after the question is complete: "is greedy approach correct here", "is zero coins allowed as answer".
const TRAILER = /(?: here| as (?:an? )?(?:answer|input|output|result))$/;
const ARTICLE = new Set(['a', 'an', 'the']);
const ADVERB = new Set(['always', 'ever', 'never', 'really', 'actually', 'strictly', 'necessarily', 'all']);
const PRONOUN = new Set(['i', 'we', 'you', 'it', 'they', 'there', 'he', 'she']);
// An inverted auxiliary (the decision's list plus was, were, have, has).
const AUX = new Set([...MODAL, ...COPULA, 'does', 'was', 'were', 'have', 'has']);
const BE_FORM = new Set(['is', 'are', 'was', 'were']);
// Words that cannot stand in the subject: verbs and adverbs of a dropped-subject statement, and glue
// that starts a second clause or a sum.
const NOT_IN_SUBJECT = new Set([...NOT_SUBJECT, ...STATEMENT_NEXT].filter((w) => !PRONOUN.has(w) && !NUMBER.has(w) && w !== 'of' && w !== 'this' && w !== 'that'));
const QUANTIFIER_ONLY = new Set([...DETERMINER, ...ARTICLE]);

/**
 * "are duplicate coin values allowed", "can coin values be negative", "has the list been sorted":
 * auxiliary, a subject of one to five words, then (after "be"/"been" for a modal) a predicate word,
 * optionally followed by a noun ("a valid answer"). False when nothing but a determiner stands
 * where the subject should be ("were all different", "is the same").
 */
function endsInPredicate(all: readonly string[]): boolean {
  const ws = all.join(' ').replace(TRAILER, '').split(' ');
  const aux = ws[0] ?? '';
  let end = ws.length - 1;
  if (PREDICATE_NOUN.has(ws[end] ?? '') && ASKED_PREDICATE.has(ws[end - 1] ?? '')) end -= 1;
  if (!ASKED_PREDICATE.has(ws[end] ?? '')) return false;
  let s = end;
  if (ws[end] === 'same' && ws[s - 1] === 'the') s -= 1;
  else if (ARTICLE.has(ws[s - 1] ?? '')) s -= 1;
  while (ADVERB.has(ws[s - 1] ?? '') && s - 1 > 1) s -= 1;
  if (!BE_FORM.has(aux)) {
    // "can coins be negative", "has the list been sorted", "do coins have to be positive".
    if (ws[s - 1] !== 'be' && ws[s - 1] !== 'been') return false;
    s -= 1;
    // "will input always be valid" (review M2).
    while (ADVERB.has(ws[s - 1] ?? '') && s - 1 > 1) s -= 1;
    if (ws[s - 1] === 'to' && (ws[s - 2] === 'have' || ws[s - 2] === 'need')) s -= 2;
  }
  const subject = ws.slice(1, s);
  if (subject.length === 0 || subject.length > 5 || !subject.every(isWord)) return false;
  if (subject.every((w) => QUANTIFIER_ONLY.has(w))) return false;
  if (subject.some((w) => NOT_IN_SUBJECT.has(w))) return false;
  // "is one right": a tag on a stated value, not a question about it.
  if (subject.length === 1 && NUMBER.has(subject[0]!) && (ws[end] === 'right' || ws[end] === 'correct')) return false;
  return true;
}

/**
 * Review M2: "is integer overflow a concern", "are duplicate coins a problem", "is negative amount an
 * edge case": a copula, a short subject, then "a"/"an" and one or two words that end the turn.
 */
function asksWhatItIs(ws: readonly string[]): boolean {
  if (!BE_FORM.has(ws[0] ?? '')) return false;
  const at = ws.length - 2 >= 2 && (ws[ws.length - 2] === 'a' || ws[ws.length - 2] === 'an') ? ws.length - 2
    : ws.length - 3 >= 2 && (ws[ws.length - 3] === 'a' || ws[ws.length - 3] === 'an') ? ws.length - 3 : -1;
  if (at < 0) return false;
  return subjectWords(ws.slice(1, at), 3) && ws.slice(at + 1).every((w) => isWord(w) && !NOT_IN_SUBJECT.has(w));
}

/** Review M2: "does coin order matter", "can coin list have one element only": bare nouns, then their verb. */
function nounsThenVerb(ws: readonly string[]): boolean {
  if (!MODAL.has(ws[0] ?? '') && ws[0] !== 'does') return false;
  const at = ws.findIndex((w, k) => k >= 2 && SINGULAR_VERB.has(w));
  return at >= 2 && at <= 4 && subjectWords(ws.slice(1, at), 3) && !DETERMINER.has(ws[1] ?? '')
    && !ws.slice(at + 1).some((w) => SELF_ANSWER.has(w));
}
// "does coin value matter here no": the candidate answered their own question.
const SELF_ANSWER = new Set(['no', 'yes', 'yeah', 'nope', 'yep']);

/** One to `max` words that may stand as a subject: no verb, adverb or clause word among them. */
function subjectWords(subject: readonly string[], max: number): boolean {
  return subject.length >= 1 && subject.length <= max && subject.every((w) => isWord(w) && !NOT_IN_SUBJECT.has(w))
    && !subject.every((w) => QUANTIFIER_ONLY.has(w));
}

/** The wave-8 shapes: a determiner, a plural, a number or a bare noun with the verb a question would have. */
function invertedShape(ws: readonly string[]): boolean {
  const aux = ws[0];
  if (aux === undefined || (!MODAL.has(aux) && !COPULA.has(aux) && aux !== 'does')) return false;
  const head = ws[1];
  if (!isWord(head)) return false;
  // "are the coins sorted", "can each coin be used twice": the determiner makes it a subject.
  if (DETERMINER.has(head)) return isWord(ws[2]) && !NOT_SUBJECT.has(ws[2]);
  return bareInverted(aux, head, ws);
}

function bareInverted(aux: string, head: string, ws: readonly string[]): boolean {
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

// Wave 8c (verify M4): what a statement that lost its subject goes on with. "then" counts only with
// more after it ("is it okay then" is a question), "first" only at the end or before "and"/"then".
const CLAUSE_WORD = /^(?:(?:so|because|but|which means|that means|and (?:then|so|i|we|it|they|you))\b|then \S|first(?: (?:and|then)\b|$))/;
const NEGATED = new Set(['not', "n't"]);
const NEGATIVE_AUX = /^(?:doesn't|don't|isn't|aren't|wasn't|weren't|can't|won't|shouldn't|couldn't|wouldn't|didn't)$/;

const DO_FORM = new Set(['do', 'does', 'did']);
// Where the subject should be, these say the subject was dropped.
const NO_SUBJECT_ADVERB = new Set('now already here like just also basically really probably actually still pretty exactly almost totally'.split(' '));
const PREPOSITION = new Set(['over', 'for', 'from', 'through', 'in', 'on', 'with', 'by', 'until', 'into', 'across', 'as']);

/**
 * "do the outer loop over the amounts", "do a for loop", "does the same thing as the line before":
 * "do" is the verb, its object runs into a preposition, and no verb a question would need follows
 * ("do the coins in the list repeat" has one). "of" belongs to the subject ("does the order of coins matter").
 */
function doesWithPhrase(ws: readonly string[]): boolean {
  if (!DO_FORM.has(ws[0] ?? '') || !DETERMINER.has(ws[1] ?? '')) return false;
  const at = ws.slice(2, 5).findIndex((w) => PREPOSITION.has(w));
  return at >= 0 && !verbAfter(ws, 2);
}

// Verbs a do/modal question puts after its subject: "do the coins in the input get sorted", "did
// the test with zero pass", "does the list have duplicates" (review B1).
const QUESTION_VERB = new Set([...SINGULAR_VERB, ...(
  'need get go look pass equal work overlap stay become hold handle cover sum add run fail differ exceed return give'
).split(' ')]);
const CLAUSE_GLUE = new Set(['so', 'because', 'and', 'then', 'but', 'which']);

/** A question verb after index `from`, before any clause word, not used as a noun ("in the end"). */
function verbAfter(ws: readonly string[], from: number): boolean {
  for (let k = from; k < ws.length; k += 1) {
    const w = ws[k]!;
    if (CLAUSE_GLUE.has(w)) return false;
    if (QUESTION_VERB.has(w) && !QUANTIFIER_ONLY.has(ws[k - 1] ?? '')) return true;
  }
  return false;
}

// After a determiner subject, words that make "is/are the X …" a finished question: a predicate,
// a participle, a number, a comparison ("is the amount at most ten thousand").
const COMPARE = new Set(['at', 'most', 'least', 'less', 'more', 'than', 'bigger', 'smaller', 'larger', 'greater', 'above', 'below', 'under', 'within', 'between']);
const isParticiple = (w: string): boolean => w.length > 4 && w.endsWith('ed');

/**
 * The words before a clause word already ask a question, so the reason or plan that follows does
 * not make the turn a statement (review B1): "does the input contain zero so I should skip it",
 * "is the amount at most ten thousand because I want an array". A determiner subject that runs
 * straight into the clause word is a dropped "it": "is a bottom up table so it is fine", "are the
 * coins we already used so we skip them", "is the same as the brute force but faster".
 */
function askedBefore(before: readonly string[]): boolean {
  if (endsInPredicate(before) || asksWhatItIs(before) || nounsThenVerb(before)) return true;
  const second = before[1] ?? '';
  if (!DETERMINER.has(second)) return invertedShape(before);
  const rest = before.slice(2);
  if (rest.length === 0 || rest[0] === 'same' || (rest.length === 1 && ASKED_PREDICATE.has(rest[0]!))) return false;
  if (rest.some((w) => PRONOUN.has(w))) return false;
  if (BE_FORM.has(before[0] ?? '')) {
    return rest.slice(1).some((w, k) => !QUANTIFIER_ONLY.has(rest[k] ?? '')
      && (ASKED_PREDICATE.has(w) || COMPARE.has(w) || NUMBER.has(w) || isParticiple(w)));
  }
  return verbAfter(before, 3) || before.slice(3).includes('be');
}

/**
 * "is my loop correct yes it is", "is the coin order important here no": the candidate asked and
 * answered it themself, so nobody was asked. "is the answer yes or no" is still a question.
 */
function answersItself(ws: readonly string[]): boolean {
  return ws.some((w, k) => k >= 3 && SELF_ANSWER.has(w) && ws[k - 1] !== 'or' && ws[k + 1] !== 'or'
    && (k === ws.length - 1 || ['it', 'i', 'that', 'we', 'they'].includes(ws[k + 1] ?? '')));
}

/**
 * True when flat text that opens with an auxiliary is a statement whose subject was dropped in
 * speech (verify M4): "does not matter which order we fill it" (a negation where the subject
 * should be), "do the outer loop over the amounts first", "is a bottom up table so it is fine"
 * (the would-be subject goes on with a statement word before any predicate), "were all
 * different" (a predicate with no subject). A pronoun subject ("do I sort the coins first", "is
 * it fine so I can start") and a finished question before the clause word ("are coins sorted so
 * I can use binary search") stay questions.
 */
export function dropsSubject(f: string): boolean {
  const ws = f.split(' ').filter(Boolean);
  const aux = ws[0];
  const second = ws[1];
  if (aux === undefined || second === undefined) return false;
  const negated = (AUX.has(aux) && NEGATED.has(second)) || NEGATIVE_AUX.test(aux);
  if (negated) {
    const subject = NEGATIVE_AUX.test(aux) ? second : ws[2];
    return subject === undefined || !(PRONOUN.has(subject) || DETERMINER.has(subject) || ARTICLE.has(subject));
  }
  if (!AUX.has(aux)) return false;
  if (answersItself(ws)) return true;
  if (PRONOUN.has(second)) return false;
  // "is now sorted", "are now sorted so binary search works", "is like allowed I think" (review m1).
  if (NO_SUBJECT_ADVERB.has(second)) return true;
  if (doesWithPhrase(ws)) return true;
  for (let k = 2; k < ws.length; k += 1) {
    if (!CLAUSE_WORD.test(ws.slice(k).join(' '))) continue;
    // The question was finished before the clause word: its reason or plan follows.
    return !askedBefore(ws.slice(0, k));
  }
  // "were all different", "is the same": a predicate and nothing to say it of.
  const rest = ws.slice(1).filter((w) => !ADVERB.has(w) && !ARTICLE.has(w));
  return rest.length === 1 && ASKED_PREDICATE.has(rest[0]!);
}

/**
 * True when flat text (lowercase, no punctuation, lead-ins already removed) opens with an
 * auxiliary and the noun phrase it asks about: "can coins repeat", "do coins repeat", "are the
 * coins sorted", "is zero allowed", "can amount be zero", "are duplicate coin values allowed". False
 * for "can do it with a table", "is one too short", "should be fine", and every statement
 * `dropsSubject` names.
 */
export function opensWithInvertedSubject(f: string): boolean {
  const ws = f.split(' ').filter(Boolean);
  if (dropsSubject(f)) return false;
  return endsInPredicate(ws) || asksWhatItIs(ws) || nounsThenVerb(ws) || invertedShape(ws);
}
