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

function questionWords(line: string): string[] {
  const asked = questionSentence(line);
  if (asked === null) return [];
  const out = words(asked);
  while (out.length > 0 && LEAD_INS.has(out[0] ?? '')) out.shift();
  return out;
}

/**
 * The two lines ask the same thing: their question sentences have (nearly) the same words, whatever
 * comes before them ("Okay. So what would…" and "That makes sense. What would…"). Lines that ask
 * nothing are never the same question.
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

/** "I will add a check", "I'll fix": the interviewer speaking as if it wrote the code. */
export function roleConfusion(text: string): boolean {
  return /\bI(?:'ll| will| am going to|'m going to) (?:add|fix|change|write|implement|code)\b/i.test(text);
}
