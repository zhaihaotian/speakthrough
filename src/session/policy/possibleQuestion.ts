// A turn that might be a question the rule did not recognise (wave 8c, item 3). On the device,
// "are negative coin values allowed" was read as thinking: the brief said the cloud need not and
// may not speak, so the cloud, which saw the question, kept quiet. In hybrid the cloud may answer
// such a turn; the policy only opens the door (maySpeak) and says why, in one line of the brief.
// Decision 1 still holds: a silent verdict or refused words leave the turn to layer 1 alone.

import { holdsFloor, isFillerOnly, words } from './cues';

const LEAD_IN = new Set(['okay', 'ok', 'so', 'um', 'uh', 'hmm', 'and', 'well', 'alright', 'right', 'also', 'but', 'now', 'wait', 'actually', 'yeah', 'oh', 'sorry']);
const AUX = new Set(['can', 'could', 'do', 'does', 'did', 'is', 'are', 'was', 'were', 'will', 'would', 'should', 'may', 'have', 'has', 'shall', 'am']);
const WH = new Set(['what', "what's", 'how', 'which', 'why', 'where', 'when', 'who']);
// Anywhere in the turn: "so I was wondering how many coins there are", "and what about zero".
const ASKING = /\b(?:how many|how much|what is|what about)\b|(?<!\bi )\b(?:can|do|should) i\b/;
// "what was I going to say", "where was I": recalling their own thought, said to nobody.
const RECALL = /^(?:what|where) (?:was|were|am) (?:i|we)\b/;
// What a statement that lost its subject goes on with (wave 8c, item 2): "does not matter which
// order", "is a bottom up table so it is fine". The cloud is not invited into those.
const STATEMENT = /^(?:do|does|is|are|was|were|can|could) not\b|^(?:doesn't|don't|isn't|aren't|can't)\b|\b(?:so|because|which means|and then)\b|(?<!^)\bwhich (?:is|was|means)\b|\bthen [a-z]/;

/** The turn's words with the lead-in ("okay so", "um") taken off its start. */
function opening(text: string): string[] {
  const ws = words(text);
  let k = 0;
  while (k < ws.length - 1 && LEAD_IN.has(ws[k] ?? '')) k += 1;
  return ws.slice(k);
}

// Review M1: question word order. After an auxiliary comes its subject, never a verb, an adverb or
// "to" of a statement that lost its "I" or "it" ("can be done in one pass", "should work now",
// "have to check the boundary", "is just a loop", "is like a knapsack problem").
const NOT_SUBJECT = new Set((
  'be been being do have get go use make try take put keep add sort loop iterate return start begin write code run check '
  + 'work need fill build store compute skip handle call push pop set update think see want know say look move pick '
  + 'just also not only really probably actually basically maybe still always never even then so too very kind pretty '
  + 'going gonna gotta like to now already here same fine done nothing'
).split(' '));
// A predicate where the subject should be, then a place or time: "is empty at the start", "was
// sorted before". With a noun after it, the word is part of the subject ("are negative coin values allowed").
const PREDICATE = new Set('empty sorted allowed valid positive negative correct ok okay different unique zero null filled'.split(' '));
const PLACE_OR_TIME = new Set(['at', 'before', 'after', 'in', 'on', 'now', 'already', 'here', 'there', 'then', 'by', 'from', 'for', 'again', 'too']);
// Glue after the would-be subject: "is O of n times amount", "is dp of amount at the end".
const STATEMENT_NEXT = new Set(['of', 'too', 'than']);
// A sum where the subject should be: "is table size amount plus one".
const ARITHMETIC = new Set(['times', 'plus', 'minus']);
// "do a binary search on the answer", "does the job for the base case": "do" is the verb, its
// object runs into a preposition, and no verb a question needs follows.
const DO_WITH_PHRASE = /^(?:do|does|did) (?:a|an|the) (?:[a-z]+ ){0,2}(?:over|for|from|through|in|on|with|by|until|into|across|as)\b/;
const QUESTION_VERB = /\b(?:be|get|go|look|pass|equal|have|has|need|matter|contain|include|repeat|count|fit|change|work|come)\b/;
// "do coin values first": a plan, said with "do" as the verb.
const DO_FIRST = /^do (?!(?:i|we|you|they)\b)(?:[a-z]+ ){1,3}first$/;
// Asked and answered by the candidate, or said to themself: "is my loop correct yes it is", "can
// index go negative here no", "is dp table filled correctly I think".
const SELF_ANSWERED = /\bi (?:think|guess)\b|(?<!\bor )\b(?:yes|yeah|no|nope)(?: (?:it|i|that)\b.*)?$/;
// "do it bottom up", "does it for every coin": "do" is the verb and "it" its object.
const DO_IT_OBJECT = /^(?:do|does|did) (?:it|this|that) (?:bottom|top|with|for|in|on|by|again|first|later|now|here|like|recursively|iteratively|the|a|an|this|that|over|using)\b/;
// After a wh-word, a pronoun or a determiner is a clause or a pseudo-cleft, not a question:
// "what I do here is loop", "when the amount is zero we return zero", "what this does is fill".
const CLAUSE_SUBJECT = new Set(['i', 'we', 'you', 'they', 'he', 'she', 'it', 'this', 'that', 'the', 'a', 'an', 'my', 'our', 'these', 'those']);
const AUX_AFTER_WH = new Set([...AUX, 'if', 'about']);
const ASKS_SIZE = new Set(['many', 'much', 'big', 'large', 'long', 'small', 'often', 'far', 'come']);

/** An auxiliary followed by its subject: "are negative coin values allowed", "is it okay". */
function auxThenSubject(ws: readonly string[]): boolean {
  const subject = ws[1];
  if (subject === undefined || NOT_SUBJECT.has(subject) || /n't$/.test(subject)) return false;
  if (PREDICATE.has(subject) && (ws[2] === undefined || PLACE_OR_TIME.has(ws[2]))) return false;
  const plain = ws.join(' ');
  if (DO_IT_OBJECT.test(plain)) return false;
  if ((DO_WITH_PHRASE.test(plain) || DO_FIRST.test(plain)) && !QUESTION_VERB.test(plain.split(' ').slice(2).join(' '))) return false;
  return !STATEMENT_NEXT.has(ws[2] ?? '') && !ws.slice(2, 5).some((w) => ARITHMETIC.has(w));
}

/** A wh-word that opens a question: "what is", "how many", "what if", "which coin should I pick". */
function whQuestion(ws: readonly string[]): boolean {
  const next = ws[1];
  if (next === undefined) return true;
  if (ws[0]!.endsWith("'s") || AUX_AFTER_WH.has(next) || (ws[0] === 'how' && ASKS_SIZE.has(next))) return true;
  if (CLAUSE_SUBJECT.has(next)) return false;
  // "what happens is the loop goes ...": a pseudo-cleft.
  return ws[2] !== 'is' && ws[2] !== 'are';
}

/**
 * True when a non-filler turn might ask the interviewer something: it opens with an auxiliary and
 * its subject or a wh-word in question order, or holds "how many", "how much", "what is", "what
 * about", "can I", "do I", "should I". A hold ("hmm let me think"), a recall ("what was I going to
 * say"), a dropped-subject statement and narration ("okay so now I need a loop here", "what I do
 * here is loop", "should work now") are not.
 */
export function mightAsk(text: string): boolean {
  if (isFillerOnly(text) || holdsFloor(text)) return false;
  const ws = opening(text);
  const plain = ws.join(' ');
  if (RECALL.test(plain) || STATEMENT.test(plain) || SELF_ANSWERED.test(plain)) return false;
  const first = ws[0] ?? '';
  if (AUX.has(first) && auxThenSubject(ws)) return true;
  if ((WH.has(first) || (first.endsWith("'s") && WH.has(first.slice(0, -2)))) && whQuestion(ws)) return true;
  return ASKING.test(plain);
}

/** The one line the brief gives the cloud when the rule did not read the turn as a question. */
export const MAY_BE_ASKING = 'The candidate may be asking you something; if so, answer it.';
