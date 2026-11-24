// Small deterministic readings of the turn's text that the policy itself needs: filler-only turns,
// frustration, plan words (for askApproachFirst), a done with a trailing intent, and the shape of
// a brain reply (agreement words, sentences, words). No model, no src/ai import.

import { FILLER_WORDS } from '@/contracts';

/** Lower-case words of the text (letters, digits and apostrophes), at most the first 2000 characters. */
export function words(text: string): string[] {
  return text.slice(0, 2000).toLowerCase().replace(/[‘’]/g, "'").match(/[\p{L}\p{N}']+/gu) ?? [];
}

/** "um", "uh ah", "Hmm..." and nothing else (an empty text too): never reaches the interviewer. */
export function isFillerOnly(text: string): boolean {
  return words(text).every((w) => FILLER_WORDS.includes(w));
}

/** Compares two lines the way a listener would: case, punctuation and spacing do not matter. */
export function normalise(text: string): string {
  return words(text).join(' ');
}

const FRUSTRATION = [
  /\bso frustrat/i, /\bthis is (so )?(frustrating|annoying|stupid|hard)\b/i, /\bi give up\b/i, /\bi hate (this|it)\b/i,
  /\bugh+\b/i, /\bf+u+c+k/i, /\bsh[i1]t\b/i, /\bdamn\b/i, /\bcrap\b/i,
];

/** Frustration in what they said ("this is so frustrating", "I give up", a swear word). */
export function frustrated(text: string): boolean {
  return FRUSTRATION.some((re) => re.test(text));
}

// Words that describe a plan, not one line of it: "dp[0] is 0" is a detail, "dynamic programming" is a plan.
const PLAN = [
  /\bapproach\b/i, /\balgorithm\b/i, /\b(my|the) idea\b/i, /\bthe plan\b/i, /\bmy plan\b/i, /\bdynamic programming\b/i,
  /\b(i will|i'll|i'm going to|we can|we could|i can|let's) use\b/i, /\bgreedy\b/i, /\brecurs(ion|ive|ively)\b/i,
  /\bmemoi[sz]/i, /\bbrute[\s-]?force\b/i, /\bsliding window\b/i, /\btwo pointers?\b/i, /\bhash ?(map|set|table)\b/i,
  /\bbinary search\b/i, /\b(bfs|dfs)\b/i, /\b(breadth|depth)[\s-]first\b/i, /\bbottom[\s-]up\b/i, /\btop[\s-]down\b/i,
];

/** The text talks about how to solve the problem (any plan word, or an approach name from the notes). */
export function approachCue(text: string, names: readonly string[] = []): boolean {
  if (PLAN.some((re) => re.test(text))) return true;
  const lower = text.toLowerCase();
  return names.some((name) => name.trim().length > 3 && lower.includes(name.trim().toLowerCase()));
}

const TRAILING_INTENT = [
  /\blet me (run|test|check|try)\b/i, /\bbefore that\b/i, /\b(i'll|i will|i want to|i'm going to) (run|test|check|try)\b/i,
  /\b(run|test) it first\b/i, /\bwait\b/i, /\bhold on\b/i, /\bone (more )?(second|sec|moment)\b/i,
];

/**
 * "I think I finished ... let me run first": a done phrase followed by something they will do first
 * is not a submission (the done veto). Only what comes AFTER the last done word counts.
 */
export function trailingIntent(text: string): boolean {
  const lower = text.toLowerCase();
  const done = /\b(done|finished|finish|complete|completed)\b/g;
  let last = -1;
  for (let m = done.exec(lower); m !== null; m = done.exec(lower)) last = m.index + m[0].length;
  const tail = last < 0 ? lower : lower.slice(last);
  return TRAILING_INTENT.some((re) => re.test(tail));
}

/** Words that agree with the candidate; banned when what they said differs from the facts. */
export const AGREEMENT = /\b(yes|yeah|yep|right|correct|exactly|sure|good)\b/i;

export function agrees(text: string): boolean {
  return AGREEMENT.test(text);
}

/** Spoken sentences: split at . ? ! followed by a space or the end (dp[i], 20,000 and O(n) stay whole). */
export function sentenceCount(text: string): number {
  return text.split(/[.?!]+(?:\s|$)/).filter((part) => part.trim() !== '').length;
}

export function wordCount(text: string): number {
  return text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
}

/** Words a question opens with that do not change what it asks ("Okay. So what…", "And the…"). */
const LEAD_INS: ReadonlySet<string> = new Set(['okay', 'ok', 'so', 'and', 'then', 'well', 'sure', 'alright', 'right', 'now', 'but']);

/** The last sentence of the line that asks something, or null when it asks nothing. */
export function questionSentence(line: string): string | null {
  const parts = line.match(/[^.?!]+(?:[.?!]+(?=\s|$)|$)/g) ?? [];
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = (parts[i] ?? '').trim();
    if (part.endsWith('?')) return part;
  }
  return null;
}

/** Phrases that only place a question in time ("in that run", "before your edit"): the same question either way. */
const WHEN_PHRASES = /\b(in that run|in the last run|before your edit|right now|there)\b/gi;
/** Tense and helper words that change no meaning for a listener ("is" / "was", "could have caused"). */
const SAME_WORD: Readonly<Record<string, string>> = { was: 'is', were: 'are', did: 'do', does: 'do', had: 'has' };
const HELPERS: ReadonlySet<string> = new Set(['have', 'has', 'been']);

/** "caused" and "cause", "reached" and "reaches": one stem. Short words stay as they are. */
function stem(word: string): string {
  const w = SAME_WORD[word] ?? word;
  return w.length > 4 ? w.replace(/(ed|es|e|s)$/, '') : w;
}

function questionWords(line: string): string[] {
  const asked = questionSentence(line);
  if (asked === null) return [];
  const out = words(asked.replace(WHEN_PHRASES, ' '));
  while (out.length > 0 && LEAD_INS.has(out[0] ?? '')) out.shift();
  return out.filter((w) => !HELPERS.has(w)).map(stem);
}

/**
 * The two lines ask the same thing: their question sentences have (nearly) the same words, whatever
 * comes before them ("Okay. So what would…" and "That makes sense. What would…"), in any tense and
 * wherever they place it ("is `dp` there" and "was `dp` in that run", N5). Lines that ask nothing
 * are never the same question.
 */
export function sameQuestion(a: string, b: string): boolean {
  const x = new Set(questionWords(a));
  const y = new Set(questionWords(b));
  if (x.size === 0 || y.size === 0) return false;
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both) >= 0.8;
}

const HEDGE = /\b(i )?(don'?t|do not|dunno)( really)? know\b|\bnot (really )?sure\b|\bno idea\b|\bdunno\b/i;
const ABOUT_COMPLEXITY = /complexit|big o|\bo\(|running time|\bruntime\b|\bspace\b|\bmemory\b/i;

/**
 * "I don't know", "not sure about the complexity": they say they cannot answer the question yet.
 * A hedge that opens an explanation ("I'm not sure this is right, but the window moves…") is not
 * one: non-native speakers hedge often, and cutting them off sends them to code mid-thought.
 */
export function dontKnow(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  const hit = HEDGE.exec(plain);
  if (!hit) return false;
  const after = plain.slice(hit.index + hit[0].length);
  const but = /\bbut\b/i.exec(after);
  // Only the hedge's own clause decides: "not sure, but we use extra space" is explaining.
  if (ABOUT_COMPLEXITY.test(plain.slice(0, hit.index + hit[0].length) + (but ? after.slice(0, but.index) : after))) return true;
  return !but && wordCount(after.replace(/[^\p{L}\p{N}'\s]/gu, ' ')) <= 8;
}

/**
 * "Yes, that is my idea", "That's all", "Yeah": they finished explaining. Not more explanation, so
 * "go on" would leave them waiting (they have nothing more to say).
 */
export function wrapsUp(text: string): boolean {
  const w = words(text).filter((x) => !FILLER_WORDS.includes(x));
  if (w.length <= 2) return true;
  return /^(?:(?:yes|yeah|yep|ok|okay|right|so|and|um|uh)[\s,.]+)*(?:that'?s|that is|this is|it'?s|it is)\s+(?:all|it|everything|my (?:idea|approach|plan|solution|answer))\b/i
    .test(text.trim().replace(/[‘’]/g, "'"));
}

const DEFER = [
  /\b(?:come|get|go) back to (?:it|that|this|them)\b/i, /\blater\s*(?:on)?\s*[.!]?\s*$/i,
  /\b(?:it|that|this|them) (?:for )?later\b/i, /\bskip (?:it|that|this) for now\b/i,
];

/**
 * "Let me think about it more later", "can we come back to that": they put the question off. A
 * long turn that only mentions "later" is explaining, not deferring.
 */
export function defers(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return wordCount(plain) <= 14 && DEFER.some((re) => re.test(plain));
}

/** "yes", "sure, let's do it": a short yes that answers a yes/no offer and says nothing else. */
export function shortYes(text: string): boolean {
  const plain = text.trim().replace(/[‘’]/g, "'");
  return wordCount(plain) <= 4 && /^(?:yes|yeah|yep|sure|ok|okay|alright|all right|let's|go ahead)\b/i.test(plain)
    && !/\b(?:no|not|don't|wait)\b/i.test(plain);
}

/** "I will add a check", "I'll fix": the interviewer speaking as if it wrote the code. */
export function roleConfusion(text: string): boolean {
  return /\bI(?:'ll| will| am going to|'m going to) (?:add|fix|change|write|implement|code)\b/i.test(text);
}

/**
 * Words a sentence cannot end on: it stopped before its end ("… and", "… the"). Only clear cut-offs
 * (lead decision 1, wave 5): "that" and "then" end spoken answers often ("I agree with that", "I'll
 * go with DP then"), and "some", "any", "each" stand alone ("one coin each").
 */
const OPEN_ENDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'my', 'your', 'our', 'their', 'every',
  'to',
  'and', 'or', 'but', 'so', 'because', 'if', 'which', 'while', 'when', 'where',
  'is', 'are', 'was', 'were', 'be', 'am', 'can', 'could', 'would', 'will', 'should', 'must',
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

/**
 * The preposition is stranded at the end of a finished clause: a relative opener comes before it
 * with a subject in between ("that's what I was thinking of", "the one I'm going with"). A verb
 * alone does not strand it (wave-5 review M1): "I would go with", "we start by", "I was thinking
 * about" stop before their object; the safety net answers them if nothing follows.
 */
function strandedPreposition(w: readonly string[]): boolean {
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
const SUBJECTS: ReadonlySet<string> = new Set(['i', 'we', 'you', 'they', 'it', 'he', 'she', 'which', 'that', 'this']);

/** "think so", "I hope so": a "so" that closes the sentence instead of opening the next one. */
const SO_CLOSERS: ReadonlySet<string> = new Set([
  'think', 'guess', 'hope', 'believe', 'suppose', 'say', 'said', 'do', 'did', 'not', 'afraid', 'is', 'was',
]);
/** Words that open a clause whose verb may end the sentence: "that's what I have", "all we need". */
const RELATIVE: ReadonlySet<string> = new Set(['what', 'all', 'everything', 'whatever', 'how']);
const PRONOUNS: ReadonlySet<string> = new Set(['i', 'we', 'you', 'they', 'it', 'he', 'she', 'that', 'this']);
const COPULA_MODAL: ReadonlySet<string> = new Set([
  'is', 'are', 'was', 'were', 'am', 'can', 'could', 'would', 'will', 'should', 'must',
]);
/** Before "<pronoun> is / can", these make a short answer: "yes I can", "I think it is". */
const SHORT_ANSWER: ReadonlySet<string> = new Set([
  'yes', 'yeah', 'yep', 'no', 'nope', 'think', 'guess', 'believe', 'hope', 'sure', 'maybe', 'probably', 'know',
]);

/**
 * The turn stops in the middle of a sentence (ACC-M1): no closing mark, and it ends on a word a
 * sentence cannot end on, or on "<subject> <verb that needs an object>" ("which means you need").
 * A question mark or a full stop is a finished thought, whatever the last word. Speech recognition
 * writes no closing marks, so the common spoken endings stay finished (review M1): "I think so",
 * "that's all I have", "what it means", "yes I can", "it is what it is".
 */
export function dangling(text: string): boolean {
  const t = text.trim().replace(/[‘’]/g, "'");
  if (t === '' || /[.?!]["')\]]?$/.test(t)) return false;
  const w = words(t).filter((x) => !FILLER_WORDS.includes(x));
  const last = w[w.length - 1];
  if (last === undefined) return false;
  const prev = w[w.length - 2] ?? '';
  const before = w[w.length - 3];
  // "<pronoun> <verb>" after "what" / "all" is a finished relative clause, or a short answer.
  const shortClause = PRONOUNS.has(prev) && (before === undefined || RELATIVE.has(before) || SHORT_ANSWER.has(before));
  if (last === 'so') return !SO_CLOSERS.has(prev);
  if (COPULA_MODAL.has(last)) return !shortClause;
  // "it should be", "I think it could be": a short answer, not "the time should be …".
  if (last === 'be' && COPULA_MODAL.has(prev) && (PRONOUNS.has(before ?? '') || SHORT_ANSWER.has(before ?? ''))) return false;
  if (OPEN_ENDS.has(last)) return true;
  if (PREPOSITIONS.has(last)) return !strandedPreposition(w);
  if (!NEEDS_OBJECT.has(last) || !SUBJECTS.has(prev)) return false;
  return !(before !== undefined && RELATIVE.has(before));
}

/** A complexity value ("O of n", "linear"), as the recogniser writes it. */
const COMPLEXITY_VALUE = /\bo\s*\(|\b(?:o|oh)\s+of\b|\bo\s+n\b|\bn\s+log\b|\b(?:linear|quadratic|cubic|constant|logarithmic|exponential|squared)\b/i;

/**
 * The turn ends on a finished complexity claim: "… and O of n space, that is what I have" did.
 * "the time is O of n and the space is" did not: a clause after the claim stops mid-way.
 */
export function claimClosesTurn(text: string): boolean {
  const clauses = text.split(/[,;]|\b(?:and|but|so|then)\b/i).map((c) => c.trim()).filter((c) => c !== '');
  let k = clauses.length - 1;
  while (k >= 0 && !COMPLEXITY_VALUE.test(clauses[k] ?? '')) k -= 1;
  // The claim's clause, and whatever was added after it ("that is what I have"), all finished.
  return k >= 0 && clauses.slice(k).every((c) => !dangling(c));
}
