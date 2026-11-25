// Deterministic cues in what a candidate says. Used by the classifyUtterance prefilter (certain
// cases only), by its rule fallback, and to keep the model's answer honest. Patterns run on
// flat() text: lowercase, no punctuation, apostrophes kept.

import type { UtteranceCategory } from '@/contracts';
import { extractComplexity } from '../complexity';
import { flat, words } from '../text';
import { dropsSubject, opensWithInvertedSubject } from './spokenQuestion';

const LEAD_IN = String.raw`(?:(?:ok(?:ay)?|alright|all right|so|yeah|yes|yep|and|well|cool|great|good|now|then|sorry|excuse me|um|uh|hey|hi|please|wait|actually) )*`;

// ---- done -----------------------------------------------------------------------------------

const DONE_TAIL = new RegExp(
  String.raw`^(.*?)(?:\b(?:i think|i believe|i guess|i feel like|i'd say|looks like|so|and|ok(?:ay)?|now|yeah|alright|well|then) )*`
  + String.raw`\b(?:(?:i'?m|i am|we'?re|we are) (?:all |pretty much |basically |finally )?(?:done|finished)|i(?:'ve| have)? finished)`
  + String.raw`(?: (?:now|here|i think|(?:with )?(?:it|this|that|the code|my code|the coding|coding|the solution|my solution|the implementation|writing(?: the code)?)))?$`,
);
// "when the loop ends I'm done", "once I'm done with it": part of a plan, not an announcement.
const CONDITIONAL = /\b(?:when|once|until|till|after|before|if|while|whether|unless|as soon as)\b/;

/** True for an explicit "I'm done" / "I'm finished" that ends the utterance. */
export function saysDone(utterance: string): boolean {
  if (/\?\s*$/.test(utterance)) return false;
  // Only the last sentence counts. Speech without punctuation is one long sentence, so there
  // any conditional anywhere makes the ending uncertain, and the model decides instead.
  const last = utterance.split(/[.!?]+/).map((part) => part.trim()).filter(Boolean).pop() ?? '';
  const m = DONE_TAIL.exec(flat(last));
  if (!m) return false;
  return !CONDITIONAL.test(m[1] ?? '');
}

const DONE_LOOSE = /\b(?:that'?s it|that'?s all|that should be it|that should do it|that'?s everything|that'?s my (?:final )?(?:solution|answer|code)|i think (?:that|this|it) (?:is|'s) (?:it|all|done|finished|complete)|(?:the )?(?:code|solution) is (?:done|finished|complete|ready)|i(?:'m| am) finished|finished)$/;

/** Looser endings ("that should be it") that the rule fallback takes as done. */
export function probablyDone(utterance: string): boolean {
  if (/\?\s*$/.test(utterance)) return false;
  return DONE_LOOSE.test(flat(utterance));
}

// ---- requests to the interviewer ------------------------------------------------------------

const REPEAT_OBJECT = String.raw`(?: (?:that|it|this|yourself|the (?:question|problem|hint|example|last (?:part|bit|thing|one|sentence))|what you (?:just )?said))?`;
const AGAIN = String.raw`(?: (?:again|please|once more|one more time|for me))*`;
const REPEAT: RegExp[] = [
  new RegExp(String.raw`\b(?:can|could|would|will|may) you (?:please |just |kindly )?(?:repeat|restate)${REPEAT_OBJECT}${AGAIN}$`),
  new RegExp(String.raw`\b(?:can|could|would|will) you (?:please )?say (?:that|it|this)(?: (?:again|once more|one more time))(?: please)?$`),
  new RegExp(String.raw`^${LEAD_IN}(?:please )?(?:repeat|say) (?:that|it|the question)(?: again| once more| one more time)?(?: please)?$`),
  new RegExp(String.raw`^${LEAD_IN}(?:what was that|what did you say|say again|come again|pardon|pardon me|i beg your pardon|one more time(?: please)?|again please)$`),
  /\bi (?:didn'?t|did not|couldn'?t|could not) (?:quite |really )?(?:catch|hear|get) (?:that|you|it|the (?:question|last part|last bit))$/,
];

const SLOWER: RegExp[] = [
  /\b(?:can|could|would|will) you (?:please )?(?:say|speak|talk|repeat|go|explain|read)(?: (?:that|it|this|the question|the problem|again|a bit|a little))* (?:more slowly|slower|slowly)\b/,
  /\b(?:can|could|would|will) you (?:please )?slow down\b/,
  new RegExp(String.raw`^${LEAD_IN}(?:a (?:little |bit )+)?(?:more slowly|slower|slow down|speak (?:more )?slowly|speak slower|not so fast)(?: please)?$`),
  /\b(?:you'?re|you are|that'?s|that was|it'?s|it was) (?:speaking |talking |going )?(?:a bit |a little |way |much )?too fast\b/,
  /\btoo fast for me\b/,
];

const TIME_ASK: RegExp[] = [
  /\bhow much (?:more )?time (?:do (?:i|we) (?:still )?have|have (?:i|we) got|is (?:there )?(?:left|remaining)|(?:is |are )?left|remains|remaining|(?:i|we) (?:have|get|got))\b/,
  /\bhow many (?:more )?minutes (?:do (?:i|we) (?:still )?have|are (?:there )?(?:left|remaining)|(?:is |are )?left|remaining|(?:i|we) (?:have|get|got))\b/,
  /\bhow long do (?:i|we) (?:still )?have(?: left| for (?:this|that|the (?:interview|problem|question)))?$/,
  /\bhow are we (?:doing )?(?:on|for) time\b/,
  /\bhow much time$/,
  /\bwhat'?s the time (?:left|remaining)\b/,
];

const HOW_TO_SAY: RegExp[] = [
  /\bhow (?:do|can|would|should|could) (?:you|i|we|one) say\b/,
  /\bhow to say\b/,
  /\bwhat(?:'s| is) the (?:english )?(?:word|term|phrase|name|expression) for\b/,
  /\bwhat do you call\b.*\bin english\b/,
  /\bhow (?:do|can|should) i (?:express|phrase|put) (?:this|that|it)\b/,
];

const any = (patterns: RegExp[], text: string): boolean => patterns.some((re) => re.test(text));

export const asksToRepeat = (utterance: string): boolean => any(REPEAT, flat(utterance));
export const asksForSlower = (utterance: string): boolean => any(SLOWER, flat(utterance));
export const asksForTime = (utterance: string): boolean => any(TIME_ASK, flat(utterance));
export const asksHowToSay = (utterance: string): boolean => any(HOW_TO_SAY, flat(utterance));

// ---- questions --------------------------------------------------------------------------------

export type QuestionCue = 'direct' | 'self' | 'none';

const MODAL_INVERSION = /\b(?:can|could|should|shall|may|must) (?:i|we|you|it|the|this|that|there|they|a|an|my|our|each|every|any|all)\b/;
// "do it for every coin" tells what to do; a question would be "does it" or "do I".
const AUX_START = String.raw`(?!do it\b)(?:do|does|did|is|are|was|were|will|would|am|have|has) (?:i|we|you|it|the|this|that|there|they|these|those|a|an|my|our|any|all)\b`;
const WH_START = String.raw`(?:what (?:is|are|about|should|do|does|did|happens (?:if|when|with|to|for)|will happen (?:if|when|with|to|for)|would|will (?:it|the|this|that|i|we|you|they|be)\b|kind|type|size|range|exactly|can|counts)|what's|how (?:many|much|long|large|big|should|do|does|would|is|are|about|can)|which (?:one|should|of)|why (?:is|does|do|not|can't)|where (?:is|does|do|should)|who\b)`;
// A clause start: the beginning, after sentence punctuation or a comma, or after a short lead-in.
// "like" is NOT a clause start: in speech it mostly fills in front of an explanation ("dp of i is
// like what is the smallest…"). LIKE_QUESTION below takes the one shape that is a question.
const CLAUSE = String.raw`(?:^|[.?!,;:]\s*|\b(?:and|but|so|also|then|or|sorry|ok(?:ay)?|wait|um|uh)[, ]+)`;
const AUX_QUESTION = new RegExp(`${CLAUSE}(?:${AUX_START})`);
const WH_QUESTION = new RegExp(`${CLAUSE}(?:${WH_START})`);
// "like how many coins will it have": a like + WH clause that ends on an inverted auxiliary and subject.
const LIKE_QUESTION = /\blike (?:how (?:many|much|long|big)|what) [^.?!,]*\b(?:will|would|can|could|does|do|is|are) (?:it|they|there|we|you)(?: \w+){0,2}$/;
// "what will happen is…", "what we do is…": a pseudo-cleft, which explains instead of asking.
const PSEUDO_CLEFT = /\bwhat (?:will happen|happens|we do|i do|you do|we need|i need|we want|i want) is\b/g;
const MUSING = /\bwhat if\b|\bi wonder\b|\bi'm wondering\b|\bi am wondering\b/;
// "um" is not here on purpose: it comes before real questions too.
const SELF_TALK = /^(?:hm+|let me (?:think|see))\b|\blet me think\b/;
// Speaking to the interviewer by name of role: "should I…", "do you want…".
const ADDRESSING = /\b(?:can|could|should|shall|may|do|would|will) (?:i|we|you)\b/;

/**
 * 'direct' = phrased as a question to the interviewer; 'self' = a question the candidate is
 * asking themself ("hmm, what if…"); 'none' = not a question at all.
 */
// "then we can see how can we make the amount": a question inside a statement, not to the interviewer.
const EMBEDDED = /\b(?:see|know|figure out|find out|decide|think about|understand|work out) (?:how|what|which|where|why|whether|if) (?:can|could|should|shall|may|must|do|does|did|is|are|will|would) (?:i|we|you|it|the|this|that|there|they)\b/g;

export function questionCue(utterance: string): QuestionCue {
  let lower = utterance.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().replace(EMBEDDED, ' ').replace(PSEUDO_CLEFT, ' ');
  let f = flat(utterance).replace(EMBEDDED, ' ').replace(PSEUDO_CLEFT, ' ');
  const marked = lower.includes('?');
  // A statement that lost its subject (wave 8c, M4): its opening auxiliary asks nothing, but a
  // question later in the turn still counts.
  const dropped = droppedSubjectAux(utterance);
  if (dropped !== null) {
    const at = lower.search(new RegExp(`\\b${dropped}(?![a-z'])`));
    if (at >= 0) lower = lower.slice(at + dropped.length);
    f = flat(lower);
  }
  const inverted = MODAL_INVERSION.test(f) || AUX_QUESTION.test(lower) || WH_QUESTION.test(lower) || LIKE_QUESTION.test(f) || (dropped === null && invertedAtStart(utterance));
  // Speech recognition often drops the question mark, so "what if" and "I wonder" count on their own.
  const musing = MUSING.test(f);
  if (!marked && !inverted && !musing) return 'none';
  if ((musing || SELF_TALK.test(f)) && !ADDRESSING.test(f)) return 'self';
  return 'direct';
}

// Wording that is a question to the interviewer whatever the punctuation: the utterance opens
// with an inverted auxiliary ("should I…", "does the string…", "can we assume…").
const OPENER_LEAD_IN = String.raw`(?:(?:ok(?:ay)?|alright|all right|so|yeah|yes|and|also|well|now|then|sorry|excuse me|um+|uh+|hey|wait|actually|but|oh|one (?:more )?(?:quick )?question|(?:a )?quick question|another question|(?:i have )?(?:a|one) question|just to (?:clarify|confirm|check|be sure|make sure)|by the way|one more thing|before i (?:start|begin|code)|first|for (?:the|this|that) [a-z]+(?: [a-z]+)?) )*`;
const OPENS_AS_QUESTION = new RegExp(`^${OPENER_LEAD_IN}(?:${[
  String.raw`(?:should|shall|can|could|may|must) (?:i|we)\b`,
  String.raw`do (?:i|we|you)\b`,
  String.raw`does (?:it|the|this|that|a|an|each|every|case|order|[a-z]+ (?:mean|matter|count|have|need|include|contain))\b`,
  String.raw`did you\b`,
  String.raw`am i\b`,
  String.raw`(?:is|are|was|were) (?:the|this|that|it|there|these|those|a|an|my|our|any|all|each|every|uppercase|lowercase|(?!(?:basically|just|really|probably|actually|pretty|also|still|not|kind|exactly|almost|totally)\b)[a-z]+ (?:allowed|possible|valid|guaranteed|considered|different|the same|ok(?:ay)?|fine|enough)\b)\b`,
  String.raw`(?:will|would) (?:the|there|it|this|that|you|a|an)\b`,
  String.raw`(?:can|could) (?:the|there|it|this|that|a|an|you|they|we assume)\b`,
  String.raw`what (?:is|are|should|happens|kind|type|will|would you|do you|does)\b`,
  String.raw`what's\b`,
  String.raw`how (?:many|much|long|large|big|should (?:i|we)|do you|does the|would you)\b`,
  String.raw`which\b`,
].join('|')})`);
const LEAD_IN_AT_START = new RegExp(`^${OPENER_LEAD_IN}`);

/** "can coins repeat", "is zero allowed": the first sentence opens with an auxiliary and its subject (decision 7). */
function invertedAtStart(utterance: string): boolean {
  const first = utterance.split(/[.!?]+/).map((part) => part.trim()).find(Boolean) ?? '';
  if (!opensWithInvertedSubject(flat(first).replace(LEAD_IN_AT_START, ''))) return false;
  // "is n squared" with no "?" is a complexity answer that lost its "it", not a question.
  if (utterance.includes('?')) return true;
  const stated = extractComplexity(first);
  return stated.time === null && stated.space === null;
}

/**
 * The opening auxiliary of an unmarked turn whose first sentence is a statement with its subject
 * dropped ("do the outer loop over the amounts first", "does not matter which order"); else null.
 */
function droppedSubjectAux(utterance: string): string | null {
  if (utterance.includes('?')) return null;
  const opening = flat(firstSentence(utterance)).replace(LEAD_IN_AT_START, '');
  return dropsSubject(opening) ? opening.split(' ')[0] ?? null : null;
}

const firstSentence = (utterance: string): string => utterance.split(/[.!?]+/).map((part) => part.trim()).find(Boolean) ?? '';

// "What is wrong here" is said to the screen, and "how long would the brute force take" to themself.
const ABOUT_OWN_CODE = /\b(?:wrong|going on|happening|failing|broken|the bug|my (?:code|solution|approach|idea)|not working|brute force|would (?:this|that|it) take)\b/;

/**
 * True when the utterance, or its first sentence, opens as a question to the interviewer. Later
 * sentences are not looked at: "I'll use a set. Does that make sense?" is first of all an idea.
 */
export function opensAsQuestion(utterance: string): boolean {
  const first = utterance.split(/[.!?]+/).map((part) => part.trim()).find(Boolean) ?? '';
  const f = flat(first);
  if (!OPENS_AS_QUESTION.test(f) && !invertedAtStart(utterance)) return false;
  if (droppedSubjectAux(utterance) !== null) return false;
  return !MUSING.test(f) && !SELF_TALK.test(f) && !ABOUT_OWN_CODE.test(f) && !new RegExp(PSEUDO_CLEFT.source).test(f);
}

// Saying the problem back in their own words: not an idea yet, and nothing to react to.
const RESTATES = new RegExp(`^${OPENER_LEAD_IN}(?:(?:basically|essentially) )*(?:${[
  String.raw`(?:i|we) (?:(?:just|only|basically) )?(?:need|have|want|am supposed|'m supposed|are supposed|'re supposed) (?:to (?:find|return|get|compute|calculate|figure out|determine|output|look for|give|print)|the|a|an)\b`,
  String.raw`(?:i|we)(?:'m| am| are|'re) (?:given|looking for|asked|supposed)\b`,
  String.raw`(?:the )?(?:task|problem|question|goal|job) (?:is|asks|wants|says)\b`,
  String.raw`you want me to\b`,
  String.raw`in other words\b`,
  String.raw`if i understand\b`,
  String.raw`let me (?:make sure i understand|rephrase|restate|repeat the problem|read the problem)\b`,
  String.raw`(?:the )?(?:input|output|answer|result) (?:is|will be|would be|should be)\b`,
].join('|')})`);

export const restatesProblem = (utterance: string): boolean => RESTATES.test(flat(utterance));

const HINT_REQUEST = /\b(?:can|could|may|would|will) (?:you|i) (?:please |maybe |just )?(?:give me|get|have) (?:a|another|some|one more|any) (?:small |little |tiny )?(?:hint|clue)s?\b|\bi (?:need|want|would like|'d like) (?:a|another|some) (?:small |little )?(?:hint|clue)\b/;

/** An explicit request for a hint: certain enough to skip the model. */
export const asksForHint = (utterance: string): boolean => HINT_REQUEST.test(flat(utterance));

// ---- other categories -----------------------------------------------------------------------

const STUCK = /\bi(?:'m| am) (?:really |kind of |a bit |a little |totally |completely |so )?(?:stuck|lost)\b|\b(?:can|could|may|would) (?:you|i) (?:please )?(?:give me|get|have) (?:a |another |some |one more )?(?:hint|clue|help)\b|\b(?:a|another|any|some) (?:small |little )?hints?\b|\bi (?:have|'ve got|got) no (?:idea|clue)\b|\bi (?:don'?t|do not) (?:really )?know (?:how|what|where)\b|\bi(?:'m| am) not (?:really |quite )?sure (?:how|what|where)\b|\bi (?:can'?t|cannot) (?:figure|think of|see how|work out)\b|\bi need (?:a |some )?(?:hint|help)\b|\bno idea\b/;

const START_CODING = /\b(?:let me|let's|i'?ll|i will|i'?m going to|i am going to|i'm gonna|i want to|i'd like to|i would like to|can i|should i|i can|i'll just) (?:now |just |go ahead and |start to |start |begin to |begin )?(?:cod(?:e|ing)|writ(?:e|ing)|implement(?:ing)?|typ(?:e|ing))\b|\bstart (?:coding|writing|implementing|to code|to write)\b|\bcode (?:it|this|that) up\b|\bjump into (?:the )?cod(?:e|ing)\b/;

const TRACING = /\b(?:trace|tracing|dry run)\b|\b(?:walk|step|run|go)(?:ping|ning|ing)? through (?:it|this|the code|my code|the first example|the second example|(?:an|the|one|a (?:small|quick|simple)) example|(?:a|the) test case)\b|\bat the (?:first|second|third|fourth|last|next) [a-z]+\b|\b(?:for|with|take|using|on) (?:the |this |an |my )?(?:example|input|string|array)\b.*\b(?:we get|i get|returns?|gives?|becomes?|answer is|result is|best is|moves? to|stays?|jumps? (?:to|back))\b|\b(?:it|this|that|the code) returns \d+\b/;

const EDGE_CUE = /\b(?:edge case|corner case|special case|tricky case|what about|what happens (?:if|when|with)|like in|such as|for example|for instance|what if|handle the case|in the case)\b/;

const APPROACH = /\b(?:my (?:idea|approach|plan|solution|first thought)|the (?:idea|approach|plan|simplest way|naive way|easiest way|brute force|straightforward way|obvious way) (?:is|would be)|(?:simplest|easiest|naive|brute force) (?:way|approach|solution)|(?:we|i) (?:can|could|should|would|will|might) (?:use|keep|try|sort|iterate|loop|maintain|store|go with|start with|do (?:it|this) (?:with|by|using))|i (?:keep|store|maintain|track|use|sort|scan|iterate over|loop over) |i'?(?:ll|d) (?:use|keep|try|sort|iterate|loop|maintain|store|go with|start with)|i(?: want| am going|'m going) to (?:use|keep|try|sort|maintain|store)|sliding window|two pointers?|hash ?(?:map|set|table)|brute force|binary search|dynamic programming|nested loops?|two loops|use (?:a|an|the) (?:set|map|stack|queue|heap|counter|dictionary|array|window))\b/;

const SMALL_TALK_ATOM = String.raw`(?:ok(?:ay)?|k|sure|yes|yeah|yep|no|nope|alright|all right|got it|i see|makes sense|sounds good|thanks?(?: you)?(?: so much| very much| a lot)?|hi(?: there)?|hello|hey|good (?:morning|afternoon|evening)|nice to meet you(?: too)?|great|cool|perfect|right|fine|understood|no problem|you'?re welcome|bye|goodbye|then)`;
const SMALL_TALK = new RegExp(`^${SMALL_TALK_ATOM}(?: ${SMALL_TALK_ATOM})*$`);

// "Can you give me a moment?" is phrased as a question but asks for nothing except quiet.
const WANTS_A_MOMENT = /\b(?:give me|i need|just|take|for) (?:a|one) (?:moment|second|sec|minute)\b|\bone (?:moment|second|sec)\b|\bhold on\b|\bbear with me\b|\blet me (?:just )?(?:think|see)\b|\bi need to think\b/;

export const asksForAMoment = (utterance: string): boolean => WANTS_A_MOMENT.test(flat(utterance));
export const saysStuck = (utterance: string): boolean => STUCK.test(flat(utterance));
export const saysStartCoding = (utterance: string): boolean => START_CODING.test(flat(utterance));
export const soundsLikeTracing = (utterance: string): boolean => TRACING.test(flat(utterance));
export const hasEdgeCue = (utterance: string): boolean => EDGE_CUE.test(flat(utterance));
export const soundsLikeApproach = (utterance: string): boolean => APPROACH.test(flat(utterance));
export const isSmallTalk = (utterance: string): boolean => SMALL_TALK.test(flat(utterance));

// ---- plausibility ------------------------------------------------------------------------------

const NUMBER_WORD = '(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)';

// Categories that make the interviewer act (run the hidden tests, replay a line, give a hint).
// A model may only choose one when the utterance has at least a word that points that way.
const SUPPORT: Partial<Record<UtteranceCategory, RegExp>> = {
  done: /\b(?:done|finish(?:ed)?|complete[d]?|ready|that'?s (?:it|all|everything)|that should (?:be|do|work)|all set|good to go|submit|works now)\b/,
  stuck: /\b(?:stuck|hints?|help|clue|lost|confused|struggling|no idea|not sure|don'?t know|do not know|can'?t|cannot|how (?:to|do i|can i|should i))\b/,
  repeat: /\b(?:repeat|again|pardon|say that|say it|what was that|what did you say|catch|hear|one more time|once more)\b/,
  slower: /\b(?:slow|slower|slowly|fast)\b/,
  timeAsk: /\b(?:time|minutes?|long|clock)\b/,
  howToSay: /\b(?:say|word|english|call|express|phrase|term)\b/,
  startCoding: /\b(?:cod(?:e|ing)|writ(?:e|ing)|implement(?:ing)?|typ(?:e|ing)|start|begin)\b/,
  // Tracing earns a tick on the checklist, so it needs a step with a value in it: "left moves to
  // 2", "it returns three", "at the second b", or the word itself.
  tracing: new RegExp([
    String.raw`\b(?:trace|tracing|dry run|(?:walk|step|run|go)(?:ping|ning|ing)? through)\b`,
    String.raw`\bat the (?:first|second|third|fourth|fifth|last|next)\b`,
    String.raw`\b(?:moves?|jumps?|goes|stays?|starts?|becomes?|returns?|gives?|get|gets|is|equals|prints?) (?:to |at |back to |up to )?(?:index |position )?(?:\d+|${NUMBER_WORD})\b`,
  ].join('|')),
};

/** False when a model's label has nothing in the utterance to stand on. */
export function plausible(category: UtteranceCategory, utterance: string): boolean {
  const support = SUPPORT[category];
  return support ? support.test(flat(utterance)) : true;
}

// ---- fillers ----------------------------------------------------------------------------------

const FILLER = /^(?:um+|uh+|er+|erm+|ah+|hm+|mm+|like|well|so|you know|i mean|let me see|let me think)$/;

/** Share of the words that are fillers ("um", "uh", "hmm"), 0–1. */
export function fillerShare(utterance: string): number {
  const f = flat(utterance).replace(/\b(?:you know|i mean|let me see|let me think)\b/g, 'um');
  const tokens = f ? f.split(' ') : [];
  if (tokens.length === 0) return 0;
  return tokens.filter((t) => FILLER.test(t)).length / tokens.length;
}

// ---- v0.3 layer-1 cues ------------------------------------------------------------------------
// The four categories the policy answers from layer 1 when the brain is not there (LAYER1_CATEGORIES),
// plus the turns that must have no side effect at all (filler, frustration). Each needs words that
// point at the interviewer: thinking aloud about "line 5" while typing is not a question.

const SMALL_NUMBER = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty)(?: (?:one|two|three|four|five|six|seven|eight|nine))?`;
const ORDINAL = String.raw`(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|twentieth)`;
const LINE_REF = new RegExp([
  String.raw`\bline (?:number )?(?:\d+(?:st|nd|rd|th)?|${SMALL_NUMBER})\b`,
  String.raw`\b(?:\d+(?:st|nd|rd|th)|${ORDINAL}) line\b`,
  String.raw`\b(?:this|that|the last|the first|the second|my) line\b`,
].join('|'));
const CODE_TROUBLE = /\b(?:wrong|error|errors|bug|bugs|crash(?:es|ed|ing)?|fail(?:s|ed|ing)?|syntax|grammar|compile[sd]?|compiling|parse[sd]?|indent\w*|typo|broken|invalid)\b/;
const CODE_REQUEST = /\b(?:can|could|would|will) (?:you|i) (?:please |just )?(?:help|check|look|tell|see)\b|\bhelp me\b|\btake a look\b/;
const MY_CODE = /\b(?:my|the|this) (?:code|function|solution|program|implementation)\b/;
const WHY_CRASH = /\bwhy (?:does|did|is|do|would) (?:it|this|that|my code|the code|my function|line \S+) (?:crash|fail|break|error|throw|not work|not run|give an error)/;

/** "Can you check line 11?", "is there something wrong with this line?", "why does it crash?". */
export function asksAboutCode(utterance: string): boolean {
  const f = flat(utterance);
  if (WHY_CRASH.test(f)) return true;
  const direct = questionCue(utterance) === 'direct';
  if (LINE_REF.test(f)) return direct || CODE_REQUEST.test(f) || CODE_TROUBLE.test(f);
  if (MY_CODE.test(f)) return (direct || CODE_REQUEST.test(f)) && (CODE_TROUBLE.test(f) || /\b(?:check|look at|take a look)\b/.test(f));
  return direct && /\b(?:syntax|grammar|compile|compiles|indentation)\b/.test(f);
}

const IDEA_CHECK = new RegExp(String.raw`(?:\b(?:is|does|would|will|did) (?:that|this|it) (?:sound |look |seem )?(?:ok(?:ay)?|alright|all right|right|fine|correct|good|reasonable|acceptable|make sense|work)|\b(?:makes|make) sense|\bsounds? (?:good|ok(?:ay)?|right|reasonable)|\bam i on the right track)(?: (?:to you|for you|with you|so far))?$`);

/** "Is that okay?", "does that make sense?": asks for a reaction to what was just said. */
export function checksIdea(utterance: string): boolean {
  const last = utterance.split(/(?<=[.!])\s+/).map((part) => part.trim()).filter(Boolean).pop() ?? '';
  const f = flat(last);
  if (!IDEA_CHECK.test(f)) return false;
  // "sounds good" alone is small talk; asked, it wants a reaction.
  if (/^(?:ok(?:ay)? |so |yeah |yes |great |cool )*(?:sounds? (?:good|ok(?:ay)?|right|reasonable)|makes sense)$/.test(f)) return /\?\s*$/.test(last);
  return true;
}

const CLARIFY_LAST = new RegExp([
  String.raw`\bwhat do you mean\b`,
  String.raw`^${LEAD_IN}what\??$`,
  String.raw`\bi (?:don'?t|do not|didn'?t|did not) (?:quite |really )?(?:understand|get) (?:the question|what you mean|you|that|your question|what you said|it)\b`,
  String.raw`\bwhat does (?:that|this|it) mean\b`,
  String.raw`\bwhat are you asking\b`,
  String.raw`\b(?:can|could) you (?:please )?(?:explain|clarify) (?:that|what you mean|the question|your question)\b`,
].join('|'));

/** "What do you mean?", "sorry, what?": the interviewer's last line was not understood. */
export const asksWhatYouMean = (utterance: string): boolean => CLARIFY_LAST.test(flat(utterance));

const RUN_FIRST = /\b(?:let me|let's|i'll|i will|i'm going to|i am going to|i'm gonna|i want to|i need to|i'd like to|i would like to|i should) (?:just |quickly )?(?:run|test|try|check)(?: (?:it|this|that|the code|my code|the tests?|the examples?|a test|some tests|a few tests))? first\b/;
const RUN_INTENT = /\b(?:let me|let's|i'll|i will|i'm going to|i am going to|i want to|i need to) (?:just |quickly )?(?:run|test|try)\b|\bbefore that\b/;
// "before that, let me run the tests": the same request without "first".
const BEFORE_THAT_RUN = /^(?:ok(?:ay)? |so |wait |but |and |actually |um |uh )*before that (?:i think )?(?:let me|let's|i'?ll|i will|i'm going to|i want to|i need to) (?:just |quickly )?(?:run|test|try|check)\b/;
const DONE_SOMEWHERE = /\b(?:(?:i'?m|i am|we'?re|we are) (?:all |pretty much |basically )?(?:done|finished)|i(?:'ve| have)? finished|i think (?:that'?s|that is) it)\b/;

/**
 * "Let me run it first", "I'll test it first", and the done veto: a done phrase followed by an
 * intent to run or test ("I think I finished … let me run first") is not done yet.
 */
export function willRunFirst(utterance: string): boolean {
  const f = flat(utterance);
  if (RUN_FIRST.test(f)) return true;
  if (BEFORE_THAT_RUN.test(f)) return true;
  const done = DONE_SOMEWHERE.exec(f);
  return done !== null && RUN_INTENT.test(f.slice(done.index + done[0].length));
}

const FILLER_WORD = /^(?:u+m+|u+h+|a+h+|e+r+m*|h+m+|m+|mhm|uhm)$/;

/** Nothing but "um", "uh", "ah", "hmm": never reaches the interviewer, answers nothing. */
export function fillerOnly(utterance: string, fillerWords: readonly string[]): boolean {
  const tokens = words(utterance);
  return tokens.length > 0 && tokens.every((t) => fillerWords.includes(t) || FILLER_WORD.test(t));
}

const FRUSTRATED = /\b(?:so|really|very|this is|that'?s|it'?s|getting) (?:so |really )?(?:frustrating|annoying|annoyed|frustrated)\b|\bi(?:'m| am) (?:so |really )?(?:frustrated|annoyed)\b|\bi hate this\b/;

/** Frustration said aloud: no answer, no checklist note. The policy decides whether to encourage. */
export const soundsFrustrated = (utterance: string): boolean => FRUSTRATED.test(flat(utterance));

const STUTTER = /^(?:because|cause|'cause|and|so|but|or|like|well|um+|uh+|ah+|er+|hm+)$/;

/** "because, because yeah, exactly": small talk after a false start. */
export function smallTalkAfterFalseStart(utterance: string): boolean {
  const tokens = words(utterance);
  if (tokens.length === 0 || tokens.length > 8) return false;
  const rest = tokens.filter((t) => !STUTTER.test(t)).join(' ');
  return rest !== '' && rest !== tokens.join(' ') && (SMALL_TALK.test(rest) || /^(?:(?:yeah|yes|yep|right) )?exactly$/.test(rest));
}

const PROPOSES = /\bto solve (?:this|the|it)\b|\b(?:i|we) (?:can|could|should|would) (?:use|solve|do it|do this)\b|\bmy (?:idea|approach|plan)\b|\bthe (?:idea|approach|plan) is\b|\bmeans the (?:smallest|largest|fewest|minimum|maximum|number|best|answer|length)\b/;

/**
 * While code is being typed, "I'll use a map here" is narration. An approach told as a proposal
 * ("I will use dynamic programming to solve this problem", "dp[i] means the fewest coins") is
 * still an approach.
 */
export const proposesApproach = (utterance: string): boolean => soundsLikeApproach(utterance) && (PROPOSES.test(flat(utterance)) || words(utterance).length >= 40);

/** Two or more "dp 5 is one" style values: the candidate steps through an example. */
export function stepsThroughValues(utterance: string): boolean {
  const re = new RegExp(String.raw`\b[a-z]{1,6} ?(?:of )?\d+ (?:is|equals|would be|will be|becomes) (?:\d+|${NUMBER_WORD})\b`, 'g');
  return (flat(utterance).match(re) ?? []).length >= 2;
}
