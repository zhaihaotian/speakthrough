// "What should I return if it is impossible?" is answered by the problem statement itself
// ("…, or -1 if no combination of coins does."), which the candidate may read anyway. Before wave 6
// the rule clarifier deflected it because no hidden fact shared its words (verify M4, the owner's
// "canned deflection").

import { asSentence, flat, sentences } from '../text';

// The question asks what comes out: "what should I return", "what is the output", "what if …".
const ASKS_RETURN = /\b(?:return|returns|returned|output|result)\b|\bwhat (?:is|would be|should be) the answer\b/;
// A plain ask is about the returned value itself, not "can I return early" or "is the output sorted"
// (wave 6 review m3).
const ASKS_PLAIN = /\bwhat (?:should|do|would|must|shall|can) (?:i|we) (?:return|output)\b|\bwhat (?:is|gets|should be|will be) returned\b|\b(?:return|output) (?:type|value|format)\b|\bwhat (?:is|should be|does) (?:the )?(?:output|result|return value)(?: (?:look like|be))?$/;
const ASKS_WHAT_IF = /\bwhat (?:if|happens|do i do|should i do)\b/;
// … in the case where no answer exists.
const IMPOSSIBLE_ASK = new RegExp([
  String.raw`\bimpossible\b`, String.raw`\bnot possible\b`, String.raw`\bisn't possible\b`,
  String.raw`\b(?:can't|cannot|can not|couldn't) be (?:made|done|reached|formed|found|solved)\b`,
  String.raw`\bno (?:way|solution|answer|combination|valid|such)\b`, String.raw`\bunreachable\b`, String.raw`\bnot (?:reachable|solvable|found|there|present)\b`,
  String.raw`\b(?:doesn't|does not|don't|do not) (?:work|exist|add up)\b`,
].join('|'));
// A sentence that states the outcome for that case: "if no combination of coins does", "If no
// valid window exists", "if it is not in nums".
const IMPOSSIBLE_OUTCOME = new RegExp([
  String.raw`\bif (?:no|none|nothing|there is no|there are no)\b`, String.raw`\bif (?:it|that|they|the \w+) (?:is|are|does|do) not\b`,
  String.raw`\bimpossible\b`, String.raw`\bnot possible\b`, String.raw`\botherwise\b`,
].join('|'));
const STATES_RETURN = /\breturn\b|\bthe answer is\b/;

export type ReturnAsk = 'impossible' | 'plain';

/** What kind of question about the returned value this is, if any. */
export function returnAsk(question: string): ReturnAsk | null {
  const q = flat(question);
  const impossible = IMPOSSIBLE_ASK.test(q);
  if (impossible && (ASKS_RETURN.test(q) || ASKS_WHAT_IF.test(q))) return 'impossible';
  return ASKS_PLAIN.test(q) ? 'plain' : null;
}

/** Backticks are for the eye; the answer is read aloud and shown as plain text. */
function plain(sentence: string): string {
  return asSentence(sentence.replace(/`/g, ''));
}

/** A hidden fact that says what to return when no answer exists, if the bank has one. */
export function impossibleFact(facts: readonly string[]): string | null {
  return facts.find((fact) => STATES_RETURN.test(flat(fact)) && IMPOSSIBLE_OUTCOME.test(flat(fact))) ?? null;
}

// "Given a list of integers nums and an integer target, return …": the setup is not the answer.
const GIVEN_LEAD = /^given\b.*?,\s+(?=return\b)/i;
// ", meaning t can be formed by …": an explanation the candidate did not ask for.
const ASIDE = /,\s+meaning\b[^.;]*/i;
// "…, or -1 if it is not in nums.": the clause that names the missing case.
const OR_CASE = /,\s+or\s+(\S.*?\bif\b.*?)[.]?$/i;
// A clause that ends on a bare helper verb leans on the words before it ("…, or -1 if no
// combination of coins does"): then the whole sentence is said.
const ELLIPTIC = /\b(?:does|do|did|is|are|can|will)$/;

function trimmed(sentence: string): string {
  return sentence.replace(/`/g, '').replace(GIVEN_LEAD, '').replace(ASIDE, '');
}

/**
 * The statement's words about the returned value, short enough to say aloud (wave 6 review m1, m2):
 * for an impossible case the sentence that names it, cut to its clause when that stands alone
 * ("Return -1 if it is not in nums."), else the first sentence that says "return", without its
 * "Given …" setup. "Otherwise return False" comes
 * with the sentence it follows. Null when the statement says neither.
 */
export function statementReturn(statement: string, ask: ReturnAsk): string | null {
  const all = sentences(statement).map(trimmed);
  const at = ask === 'impossible'
    ? all.findIndex((s) => IMPOSSIBLE_OUTCOME.test(flat(s)))
    : all.findIndex((s) => STATES_RETURN.test(flat(s)));
  const found = all[at];
  if (!found) return null;
  if (ask === 'impossible') {
    const clause = OR_CASE.exec(found)?.[1];
    if (clause && IMPOSSIBLE_OUTCOME.test(flat(clause)) && !ELLIPTIC.test(flat(clause))) return asSentence(`Return ${clause}`);
  }
  const prev = all[at - 1];
  if (/^otherwise\b/i.test(found) && prev) return `${plain(prev)} ${plain(found)}`;
  return plain(found);
}
