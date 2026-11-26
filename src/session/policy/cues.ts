// Small deterministic readings of the turn's text that the policy itself needs: filler-only turns,
// frustration, plan words (for askApproachFirst), a done with a trailing intent, and the shape of
// a brain reply (agreement words, sentences, words). No model, no src/ai import.

import { FILLER_WORDS } from '@/contracts';
import { cutOff } from '@/shared/cutOff';
import { statedValue } from './numbers';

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

// Short words that open a line; the acknowledgements count only with a stop or comma after them
// ("Got it. …", "Yes, …"), so "I see a bug on line 10" keeps its words (wave 8b review, B-1).
const OPENER = new RegExp(String.raw`^\s*(?:(?:okay|ok|so|right|sure|alright|all right|mm-?hm|uh-?huh)\b[\s,.!]*`
  + String.raw`|(?:got it|i see|good question|of course|as i said|yes|yeah|yep|great|good|well|hmm+|thanks|thank you|cool|nice|perfect|fine)\s*[,.!]+\s*)+`, 'i');

/**
 * The same line to a listener once its opener is set aside (wave 8, decision 4): "How would you
 * solve it, step by step?" repeats "Okay. How would you solve it, step by step?", and "Got it. …"
 * or "Yes. …" in front of the last line repeats it too (wave 8b review, B-1).
 */
export function sameLine(a: string, b: string): boolean {
  const x = normalise(a.replace(OPENER, ''));
  const y = normalise(b.replace(OPENER, ''));
  // A line that is only an opener ("Okay.") is compared whole (review m2).
  if (x === '' || y === '') return normalise(a) !== '' && normalise(a) === normalise(b);
  return x === y;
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

// The things a plan told as steps names: "fill a table from zero up and take the minimum".
const STEP_WORDS = [
  /\btable\b/i, /\bminimum\b|\bmin\b/i, /\bmaximum\b|\bmax\b/i,
  /\bfrom (?:zero|0|one|1|the (?:start|beginning|bottom))(?: (?:up|on))?\b/i, /\b(?:bottom|top)[\s-](?:up|down)\b/i,
  /\b(?:array|list|dictionary|map)\b/i, /\bminus\b/i, /\bthen\b.*\bthen\b/i,
];

// The doing part of a step: without one, "the list is from zero up" only names things (review m5).
const STEP_VERBS = [
  /\bfill(?:ing)?\b/i, /\bloop(?:s|ing)?\b/i, /\biterat/i, /\bfor (?:each|every)\b/i, /\btak(?:e|ing)\b/i,
  /\bstor(?:e|ing)\b|\bkeep(?:ing)? track\b/i, /\bsubtract/i, /\bcomput(?:e|ing)\b/i, /\bupdat(?:e|ing)\b/i,
  /\bbuild(?:ing)?\b/i, /\bgo(?:ing)? (?:through|over)\b/i,
];

// Data or a step being set up: "assume we have an array …", "dp[0] is 0 because …", "the initial value".
const DATA_WORDS = /\b(?:assume|suppose|array|list|table|dp|index|initial|base case|equal to|we have|up to the|for each|loop|iterate|store|fill)\b/i;

/**
 * An attempt at the steps in progress (wave 8, decision 4): ten words or more that set up data or
 * a step. While the approach question is open, it is answered by waiting, not by asking again.
 */
export function describesData(text: string): boolean {
  return wordCount(text) >= 10 && DATA_WORDS.test(text);
}

/**
 * The turn tells a plan as steps (wave-5 check m3): six words, a step verb and one more step word.
 * It is an attempt at the approach, so the approach question is not asked again.
 */
export function describesSteps(text: string): boolean {
  if (wordCount(text) < 6 || !STEP_VERBS.some((re) => re.test(text))) return false;
  const hits = [...STEP_WORDS, ...STEP_VERBS].filter((re) => re.test(text)).length;
  return hits >= 2;
}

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

// One piece of a turn that only asks for time. A turn is a hold when it is made of these and fillers
// alone ("mm let me think", "hmm hold on let me check", "just a second I am thinking"); one word of
// content ("…about the coins", "…later", "I would use a table") makes it a turn to answer.
const MOMENT = '(?:second|sec|moment|minute|bit|while|little(?: bit)?)';
const HOLD_PIECES = [
  `let me (?:just )?(?:think|see|check)(?: about (?:this problem|the problem|the question|it|that|this))?(?: (?:for )?a ${MOMENT})?`,
  'i need to think(?: about (?:it|that|this))?',
  `(?:give me|i need|i just need) (?:a|one) ${MOMENT}(?: to think)?`,
  `(?:just )?(?:one|a) ${MOMENT}`,
  "i(?:'m| am) (?:still |just )?thinking", 'bear with me', 'hold on', `wait(?: a ${MOMENT})?`,
  // "Can I think about it for a minute?" (wave 10, review B1): a request for time, not a question.
  `(?:can|could|may) i (?:think(?: about (?:it|that|this))?|have a ${MOMENT}(?: to think)?)(?: (?:for )?a ${MOMENT})?\\??`,
];
const HOLD_PIECE = new RegExp(`^(?:${HOLD_PIECES.join('|')})(?=$|[\\s,.!])[\\s,.!]*`, 'i');
const HOLD_FILLER = /^(?:hmm+|mm+|um+|uh+|okay|ok|so|well|yeah|right|alright|oh|just|please)(?=$|[\s,.!])[\s,.!]*/i;

/**
 * "Hmm, let me think", "give me a second", "bear with me": the whole turn asks for time to think. It
 * answers nothing and is owed no line (wave 7, decision 1): a reply would talk into the thinking.
 */
export function holdsFloor(text: string): boolean {
  let rest = text.trim().replace(/[‘’]/g, "'");
  let held = false;
  for (;;) {
    const piece = HOLD_PIECE.exec(rest);
    if (piece) { held = true; rest = rest.slice(piece[0].length); continue; }
    const filler = HOLD_FILLER.exec(rest);
    if (filler) { rest = rest.slice(filler[0].length); continue; }
    return held && rest === '';
  }
}

const YES_WORD = /^(?:yes|yeah|yep|yup|sure|ok|okay|right|mm-?hm|uh-?huh)\b[\s,.!]*/i;
const EMPTY_TAIL = /^(?:(?:that'?s right|that is right|i think so|i guess|of course|sure|please|(?:i'?m|i am) (?:fairly |pretty |quite )?sure(?: about (?:it|that))?)[\s,.!]*)*$/i;

/** "Yes", "yeah, I think so", "yes that's right": agreement and nothing they are thinking about (m4). */
export function bareYes(text: string): boolean {
  let plain = text.trim().replace(/[‘’]/g, "'");
  if (!YES_WORD.test(plain)) return false;
  while (YES_WORD.test(plain)) plain = plain.replace(YES_WORD, '');
  return EMPTY_TAIL.test(plain);
}

/** "yes", "sure, let's do it": a short yes that answers a yes/no offer and says nothing else. */
export function shortYes(text: string): boolean {
  const plain = text.trim().replace(/[‘’]/g, "'");
  return wordCount(plain) <= 4 && /^(?:yes|yeah|yep|sure|ok|okay|alright|all right|let's|go ahead)\b/i.test(plain)
    && !/\b(?:no|not|don't|wait)\b/i.test(plain);
}

/**
 * "Can you give me a test case", "can you show me an example?" (second replay of wave 12): a request
 * to the interviewer, whatever the classifier took it for. Only for an example, a test case or an
 * input: "give me the answer" is not one.
 */
export function asksForExample(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return /\b(?:give|show|tell) me (?:a|an|another|one more|some|one|the) (?:(?:small|simple|concrete|quick|specific|different|new|bigger|larger|harder|tricky) )?(?:test(?: case)?s?|examples?|inputs?|cases?|samples?)\b/i.test(plain)
    || /\b(?:can|could) (?:i|we) (?:get|have|see) (?:a|an|another|one more|some) (?:(?:small|simple|concrete|specific|different) )?(?:test(?: case)?|example|input)s?\b/i.test(plain);
}

/**
 * Third replay of wave 12: "Tell me whether I am right." on a follow-up was read as thinking aloud and
 * left in silence. A demand for a verdict, whatever the classifier took it for (`asksIfRight` in
 * goals.ts reads "am I right", "is it correct", "did I code it right" too).
 */
export function demandsVerdict(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return /\btell me (?:if |whether )?(?:i'?m|i am|it'?s|it is|this is|that'?s|that is|my (?:code|answer|idea|solution) is) (?:right|correct|wrong)\b/i.test(plain)
    || /\b(?:right|correct) or (?:not|wrong)\b/i.test(plain)
    || /\bis (?:it|this|that|my (?:code|answer|idea|solution)) (?:right|correct)(?: now)?\s*[?.!]*\s*$/i.test(plain);
}

/** "Just answer me", "give me a response", "say something", "are you there?", "hello?": they wait for a reply. */
export function demandsReply(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return demandsVerdict(plain)
    || /\bjust (?:answer|tell|reply)(?: me| the question)?\b/i.test(plain)
    || /\b(?:give|send) me (?:some |a |an |your )?(?:response|answer|reply|feedback)\b/i.test(plain)
    || /\bsay something\b|\bare you (?:still )?there\b|\bcan you hear me\b|\bplease (?:respond|reply|answer)\b/i.test(plain)
    || /^\W*(?:hello|hey|hi)(?:\W+(?:hello|hey|hi))*\W*$/i.test(plain);
}

/** "I will add a check", "I'll fix": the interviewer speaking as if it wrote the code. */
export function roleConfusion(text: string): boolean {
  return /\bI(?:'ll| will| am going to|'m going to) (?:add|fix|change|write|implement|code)\b/i.test(text);
}

/**
 * The turn stops in the middle of a sentence (ACC-M1). One rule for the session and the policy
 * (wave 6, decision 1): it lives in `@/shared/cutOff`.
 */
export const dangling = cutOff;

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

/** "Okay, I'll do it then", "let me fix that": a short turn that says they go and change the code. */
export function willFix(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  return wordCount(plain) <= 10 && /\b(?:i'll|i will|let me|i'm going to|i can) (?:do|fix|change|try|update|correct) (?:it|that|this|the code|my code)\b/i.test(plain);
}

const FIX_VERB = /\b(?:i will|i'll|i would|i'd|i need to|i have to|i should|i'm going to|i am going to|let me|it should|we need to|we should|we will|we'll)(?: just)? (?:change|fix|make|set|add|use|increase|move|replace|update|extend|resize|start|initiali[sz]e)\b/i;
// What a fix changes. "Let me set the amount to three" names an input to trace, not code to change.
const FIX_TARGET = /\b(?:size|length|len|table|array|list|range|loop|index|bound|condition|initial value|base (?:case|value)|line (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\b/i;
const NEW_VALUE = /\b(?:amount|len(?:gth)?|size|n) plus one\b|\b(?:start|begin) (?:from|at) (?:one|1)\b|\bone (?:longer|bigger|more)\b/i;
// An answer or a trace, not a change: "…so it should return two", "…and walk through it", "the example".
const ANSWERS = /\b(?:returns?|trace|tracing|walk(?:ing)? through|go(?:ing)? through|step(?:ping)? through|example|dry run)\b/i;

/**
 * "I will change the size to amount plus one", "I would make the table one longer": the turn says
 * what they will change in the code (wave 7, item 4). A diagnosis ("the array is one too short"), a
 * trace ("let me start from the beginning and trace it") or a value ("it should return two") is not one.
 */
export function statesFix(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  if (wordCount(plain) > 20 || ANSWERS.test(plain) || statedValue(plain.replace(/\bline \w+/gi, '')) !== null) return false;
  return NEW_VALUE.test(plain) || (FIX_VERB.test(plain) && FIX_TARGET.test(plain));
}

/** "Can I explain how I would solve it?", "let me walk you through my idea": they offer to explain (wave 6, decision 5). */
const OFFER = /\b(?:can|could|may|shall) i (?:first )?(?:explain|walk you through|talk you through|tell you (?:my|how|what)|describe|go through)\b|\blet me (?:first )?(?:explain|walk you through|talk you through|tell you (?:my|how|what))\b|\bi(?:'d| would) like to (?:explain|walk you through|tell you (?:my|how|what))\b/i;

/** The words after an offer that still belong to it: "how I would solve it", "my approach first". */
const OFFER_OBJECT_MAX_WORDS = 9;
/** After a clause break, this many words are the explanation itself, not the rest of the offer. */
const OFFER_TAIL_MAX_WORDS = 3;

export function offersToExplain(text: string): boolean {
  return OFFER.test(text.replace(/[‘’]/g, "'"));
}

/**
 * The offer is all the turn says (review Major 1): "can I explain my approach?" waits for "Sure, go
 * ahead.", but "let me tell you my idea, it is bottom up DP" already gave the idea, and "can I tell
 * you what I think the complexity is, O of n" already gave the claim: those are answered as such.
 */
export function bareOffer(text: string): boolean {
  const plain = text.replace(/[‘’]/g, "'");
  const m = OFFER.exec(plain);
  if (m === null) return false;
  const after = plain.slice(m.index + m[0].length);
  if (COMPLEXITY_VALUE.test(after) || wordCount(after) > OFFER_OBJECT_MAX_WORDS) return false;
  const brk = /[,;.?!:]|\s(?:so|and then|it is|it's)\s/i.exec(after);
  return brk === null || wordCount(after.slice(brk.index + brk[0].length)) <= OFFER_TAIL_MAX_WORDS;
}
