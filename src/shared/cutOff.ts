// The one rule for "this text stops in the middle of a sentence" (wave 6, decision 1). The session's
// turn assembler (how long the silence before a close must be) and the policy (an unfinished
// reading, the safety net) both ask it, so they can never disagree about where a sentence ends.
// Pure: no clock, no state.

import { FILLER_WORDS } from '@/contracts';

const FILLERS: ReadonlySet<string> = new Set(FILLER_WORDS);

/** Lower-case words (letters, digits and apostrophes), as the policy reads them. */
function wordsOf(text: string): string[] {
  return text.slice(0, 2000).toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? [];
}

/**
 * Words a sentence cannot end on: it stopped before its end ("… and", "… the"). Only clear cut-offs
 * (wave 5, decision 1): "that" and "then" end spoken answers often ("I agree with that", "I'll go
 * with DP then"), and "some", "any", "each" stand alone ("one coin each").
 */
const OPEN_ENDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'my', 'your', 'our', 'their', 'its', 'every',
  'to',
  'and', 'or', 'but', 'so', 'because', 'cuz', "'cause", 'if', 'which', 'while', 'when', 'where',
  // Review m7: "we need a hash map since" stops before its reason.
  'since', 'until', 'unless', 'although', 'whereas',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'can', 'could', 'would', 'will', 'should', 'must',
  "it's", "that's",
  // Subjects only: "it", "you" and "them" end sentences as objects ("jumps past it").
  'i', 'we',
]);

/** Prepositions: a cut-off after a noun ("the size of"), finished when stranded ("what we are looking for"). */
const PREPOSITIONS: ReadonlySet<string> = new Set([
  'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'into', 'about', 'as', 'than', 'through', 'like', 'over',
]);

/** Words that open a relative clause: "the one I was thinking of", "what we are looking for". */
const RELATIVE_OPENERS: ReadonlySet<string> = new Set(['what', 'that', "that's", 'one', 'ones', 'which', 'who', 'whatever']);

/** Before these, "that" opens what is said, not a relative clause: "my idea is that we loop through". */
const SAYS_THAT: ReadonlySet<string> = new Set([
  'is', 'was', 'think', 'thought', 'guess', 'believe', 'hope', 'know', 'say', 'said', 'mean', 'means', 'idea', 'sure',
]);

const SUBJECTS: ReadonlySet<string> = new Set(['i', 'we', 'you', 'they', 'it', 'he', 'she', 'which', 'that', 'this']);

/** Subjects that open a reduced relative clause: "the idea I came up with", "the approach we'd go for". */
const CLAUSE_SUBJECTS = /^(?:i|we|you|they)(?:'(?:d|m|re|ve|ll))?$/;

/** Before such a subject, these mean a new clause starts, not a relative one: "so we start by", "I think I'd go with". */
const NOT_A_NOUN: ReadonlySet<string> = new Set([
  'is', 'was', 'think', 'thought', 'believe', 'hope', 'know', 'say', 'said', 'mean', 'means', 'sure', 'and', 'or', 'but', 'so', 'because', 'cuz', "'cause", 'then', 'if', 'when', 'while', 'where', 'since',
  'yes', 'yeah', 'yep', 'no', 'okay', 'ok', 'well', 'now', 'first', 'next', 'here', 'there', 'maybe', 'guess', 'see',
  'are', 'were', 'am', 'can', 'could', 'would', 'will', 'should', 'must', 'do', 'did', 'like', 'right', 'just',
]);

/** A noun phrase opens with one of these within the three words before the subject: "the first idea I". */
const NOUN_PHRASE: ReadonlySet<string> = new Set([
  'the', 'a', 'an', 'only', 'best', 'first', 'last', 'thing', 'something', 'anything', 'everything',
]);
/** After the subject, one of these opens an object of its own: "we take the minimum of" is cut off. */
const DETERMINERS: ReadonlySet<string> = new Set(['the', 'a', 'an', 'my', 'our', 'your', 'its', 'their', 'this', 'that', 'each', 'every']);

/**
 * "greedy is the first idea I came up with", "it's the best I can think of": a noun phrase, then a
 * subject with no "that" (review Major 3). A fronted phrase without an article ("for this problem I
 * would go with"), a subject that opens the text or follows a conjunction, and a preposition that
 * belongs to an object of the clause ("for every amount we take the minimum of") stay cut off.
 */
function reducedRelative(w: readonly string[]): boolean {
  for (let k = w.length - 2; k >= Math.max(1, w.length - 7); k -= 1) {
    if (!CLAUSE_SUBJECTS.test(w[k] ?? '')) continue;
    const noun = w[k - 1] ?? '';
    if (NOT_A_NOUN.has(noun) || /ly$/.test(noun) || CLAUSE_SUBJECTS.test(noun)) return false;
    if (w.slice(k + 1, -1).some((x) => DETERMINERS.has(x))) return false;
    return w.slice(Math.max(0, k - 3), k).some((x) => NOUN_PHRASE.has(x));
  }
  return false;
}

/**
 * The preposition is stranded at the end of a finished clause: a relative opener comes before it
 * with a subject in between ("that's what I was thinking of", "the one I'm going with"), or a
 * reduced relative clause does ("the idea I came up with"). A verb alone does not strand it
 * (wave-5 review M1): "I would go with", "we start by", "I was thinking about" stop before their
 * object; the policy's safety net answers them if nothing follows.
 */
function strandedPreposition(w: readonly string[]): boolean {
  if (reducedRelative(w)) return true;
  // "one of", "that of" stay cut off: only a clause opened by them, with its own subject, strands one.
  const start = Math.max(0, w.length - 8);
  const clause = w.slice(start, -1);
  const opener = clause.findIndex((x, i) => RELATIVE_OPENERS.has(x) && !(x === 'that' && SAYS_THAT.has(w[start + i - 1] ?? '')));
  return opener >= 0 && clause.slice(opener + 1).some((x) => SUBJECTS.has(x) || /^(?:i|we|you|they)'/.test(x));
}

/** Verbs that need an object: "you need", "we get", "it means" stop in the middle of a thought. */
const NEEDS_OBJECT: ReadonlySet<string> = new Set([
  'need', 'needs', 'want', 'wants', 'mean', 'means', 'get', 'gets', 'make', 'makes', 'use', 'uses', 'take', 'takes',
  'put', 'puts', 'keep', 'keeps', 'store', 'stores', 'call', 'calls', 'add', 'adds', 'find', 'finds', 'compute',
  'computes', 'check', 'checks', 'compare', 'compares', 'set', 'sets', 'have', 'has',
]);

/** "think so", "I hope so": a "so" that closes the sentence instead of opening the next one. */
const SO_CLOSERS: ReadonlySet<string> = new Set([
  'think', 'guess', 'hope', 'believe', 'suppose', 'say', 'said', 'do', 'did', 'not', 'afraid', 'is', 'was',
]);
/**
 * Words that open a clause whose verb may end the sentence: "that's what I have", "all we need",
 * "it's fine as it is" (wave-5 check M1: "as it is" was read as cut off).
 */
const RELATIVE: ReadonlySet<string> = new Set(['what', 'all', 'everything', 'whatever', 'how', 'as']);
const PRONOUNS: ReadonlySet<string> = new Set(['i', 'we', 'you', 'they', 'it', 'he', 'she', 'that', 'this']);
const COPULA_MODAL: ReadonlySet<string> = new Set([
  'is', 'are', 'was', 'were', 'am', 'can', 'could', 'would', 'will', 'should', 'must',
]);
/** Before "<pronoun> is / can", these make a short answer: "yes I can", "I think it is". */
const SHORT_ANSWER: ReadonlySet<string> = new Set([
  'yes', 'yeah', 'yep', 'no', 'nope', 'think', 'guess', 'believe', 'hope', 'sure', 'maybe', 'probably', 'know',
]);

/** Also allowed before a whole-turn "it should be": "Right, it should be", "Yeah so it should be". */
const LEAD_IN: ReadonlySet<string> = new Set(['i', 'we', 'okay', 'ok', 'right', 'well', 'so', 'oh', 'alright']);

/**
 * Set phrases that close a sentence although their last word looks open (wave 7, decision 2): a
 * non-native speaker ends an explanation with "and so on" or "nothing to worry about" all the time.
 */
const FINISHED_TAILS: readonly (readonly string[])[] = [
  ['and', 'so', 'on'], ['and', 'so', 'forth'], ['etc'], ['et', 'cetera'], ['or', 'something'],
  ['or', 'so'], ['and', 'stuff'], ['and', 'things', 'like', 'that'],
];
/** "nothing to worry about", "a lot to think about", "something to work with". */
const LITTLE_TO = /(?:^| )(?:nothing|something|anything|a lot|not much) to (?:worry|think|talk) about$|(?:^| )(?:nothing|something|anything|a lot|not much) to work with$/;
/** Phrases that look finished but leave the sentence open: "first we make a table and then". */
const OPEN_TAILS: readonly (readonly string[])[] = [['and', 'then'], ['basically']];

const endsWith = (w: readonly string[], tail: readonly string[]): boolean =>
  w.length >= tail.length && tail.every((x, i) => w[w.length - tail.length + i] === x);

/** 'done' / 'cut' for a set phrase at the end, null when none matches. */
function setPhrase(w: readonly string[]): 'done' | 'cut' | null {
  if (FINISHED_TAILS.some((t) => endsWith(w, t)) || LITTLE_TO.test(w.slice(-6).join(' '))) return 'done';
  if (OPEN_TAILS.some((t) => endsWith(w, t))) return 'cut';
  return null;
}

/**
 * The text stops in the middle of a sentence: no closing mark, and it ends on a word a sentence
 * cannot end on, or on "<subject> <verb that needs an object>" ("which means you need"), or on
 * "let me". A question mark or a full stop is a finished thought, whatever the last word. Speech
 * recognition writes no closing marks, so the common spoken endings stay finished: "I think so",
 * "that's all I have", "what it means", "yes I can", "it is what it is", "fine as it is".
 * Filler words are not words here: "and um" stops on "and".
 */
export function cutOff(text: string): boolean {
  const t = text.trim().replace(/[‘’]/g, "'");
  if (t === '' || /[.?!]["')\]]?$/.test(t)) return false;
  const w = wordsOf(t).filter((x) => !FILLERS.has(x));
  const last = w[w.length - 1];
  if (last === undefined) return false;
  const prev = w[w.length - 2] ?? '';
  const before = w[w.length - 3];
  if (last === 'me' && prev === 'let') return true;
  const phrase = setPhrase(w);
  if (phrase !== null) return phrase === 'cut';
  // "<pronoun> <verb>" after "what" / "all" / "as" is a finished clause, or a short answer.
  const shortClause = PRONOUNS.has(prev) && (before === undefined || RELATIVE.has(before) || SHORT_ANSWER.has(before));
  if (last === 'so') return !SO_CLOSERS.has(prev);
  if (COPULA_MODAL.has(last)) return !shortClause;
  // "it should be", "I think it could be": a short answer when it is the whole turn; at the end
  // of an explanation ("…, it should be") the value is still to come (wave 7, decision 2).
  if (last === 'be' && COPULA_MODAL.has(prev) && (PRONOUNS.has(before ?? '') || SHORT_ANSWER.has(before ?? ''))) {
    return !w.slice(0, -3).every((x) => SHORT_ANSWER.has(x) || LEAD_IN.has(x));
  }
  if (OPEN_ENDS.has(last)) return true;
  if (PREPOSITIONS.has(last)) return !strandedPreposition(w);
  if (!NEEDS_OBJECT.has(last) || !SUBJECTS.has(prev)) return false;
  return !(before !== undefined && RELATIVE.has(before));
}
