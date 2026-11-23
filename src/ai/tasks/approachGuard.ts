// Keeps the approach out of a clarifying answer. Two locks on the same door:
// 1. questionKind(): a question about whether an idea, technique or data structure is right is
//    recognised from its wording and never reaches a model. It gets the deflection.
// 2. answerProblem(): whatever a model wrote is checked before it is spoken. An answer that names
//    a technique or anything on the hidden `avoid` list, judges or suggests an idea, states a
//    complexity, or only says "yes" is thrown away.
// Patterns run on flat() text: lowercase, no punctuation, apostrophes kept.

import { extractComplexity } from '../complexity';
import { TECHNIQUE_NAMES, TECHNIQUE_WORDS, contentStems, flat, termsNamed } from '../text';

/** Said instead of confirming, rejecting or naming an approach. */
export const DEFLECTION = 'What do you think? Walk me through your reasoning.';

export interface HiddenNotes {
  /** Technique and approach names from the hidden notes. */
  avoid: readonly string[];
  /** Everything the interviewer may say out loud: statement, examples and constraint facts. */
  notes: string;
}

/**
 * 'approach': clearly about how to solve it. Deflected without a model.
 * 'technique': touches a technique word or asks whether something is a good idea; a model may
 *   answer from the notes, but may not say yes or no.
 * 'personal': about what the candidate may do ("can I use extra space"); same restriction.
 * 'plain': a question about the problem itself.
 */
export type QuestionKind = 'approach' | 'technique' | 'personal' | 'plain';

const FILL = String.raw`(?:(?:just|also|still|always|simply|maybe|probably|first|then|now|even|really|actually|instead|rather|better) )*`;
// What a candidate may be asking permission for without revealing a plan: assumptions and outputs.
const SAFE_VERB = String.raw`(?:assume|return|expect|print|output|ignore|treat|handle|worry about|care about|modify|change|mutate|get|receive|see|have|be given|encounter|account for|support|validate|check for|ask|find|compute|calculate|determine|figure out|give|produce|report|consider (?:the |an |a )?(?:empty|case|input))`;
const PLAN_VERB = String.raw`(?:use|using|try|trying|go with|go for|start with|begin with|apply|iterate|loop|sort|precompute|memoi[sz]e|cache|scan|brute force|optimi[sz]e|store|track|keep track|remember|maintain|shrink|grow|expand|solve (?:it|this|that) (?:with|by|using)|do (?:it|this|that) (?:with|by|using|recursively|iteratively|in place|in one pass)|check (?:every|all|each)|compare (?:every|all|each))`;
const PERMISSION = String.raw`\b(?:should|shall|can|could|may|must|do|would|will|did) (?:i|we) ${FILL}(?:(?:need|have|want|try) to )?${FILL}`;
const IS_IT_OK = String.raw`\b(?:is|would|will|does|could|might|was) it (?:be )?(?:ok(?:ay)?|fine|alright|all right|possible|better|best|enough|necessary|needed|required|a good idea|good|acceptable|worth it|faster|more efficient|efficient|correct|right|wise|make sense|help) (?:to|if (?:i|we)|for me to) ${FILL}`;

// "do you think I should sort it first", "you want me to use…": the plan in the first person.
const OWN_MODAL = String.raw`\b(?:(?:i|we) (?:should|could|can|would|will|might|must|need to|have to|am supposed to|'m supposed to)|(?:want|expect|need|like) (?:me|us) to) ${FILL}`;
const ASKS_TO_PLAN = new RegExp(`(?:${PERMISSION}|${IS_IT_OK}|${OWN_MODAL})${PLAN_VERB}\\b`);
// "Can I use extra space / a built-in / the first example": about the rules, not about the idea.
const NOT_A_TECHNIQUE = /\b(?:use|using) (?:(?:any|some|the|a|an|my own|more|python'?s?) )*(?:extra|additional|constant|built ?ins?|builtins?|standard|library|libraries|imports?|helper|python|pen|paper|notes|google|internet|documentation|docs|debugger|(?:first|second|given|same) (?:example|input))\b/;
const SORT_THE_OUTPUT = /\bsort(?:ed)? (?:the |my )?(?:output|results?|answer|returned|return value)\b/;

const ABOUT_AN_IDEA = new RegExp([
  String.raw`\b(?:my|this|that|the|which|what|a|an|any|better|another|different|right|best|good|correct|other) (?:approach|idea|solution|plan|strategy|algorithm|technique|method|data structure)s?\b`,
  String.raw`\bon the right (?:track|path)\b|\bright direction\b`,
  String.raw`\b(?:how|where) (?:should|do|would|can|could|shall) (?:i|we) (?:even )?(?:start|begin|solve|approach|tackle|proceed|go about|do (?:this|it|that))\b`,
  String.raw`\bwhat (?:should|do|can|shall) (?:i|we) do (?:next|now|first|here)\b`,
  String.raw`\b(?:is|are) there (?:a|an|any) (?:better|faster|more efficient|smarter|optimal|easier|simpler|cleverer) (?:way|approach|solution|method|trick)\b`,
  String.raw`\bcan (?:i|we|it|this|that) (?:do|be done|be solved|be) (?:any )?(?:better|faster)\b`,
  String.raw`\b(?:give|get|have|need) (?:me )?(?:a|another|some|one more|any) (?:small |little )?(?:hint|clue|tip)s?\b|\bany hints?\b`,
  String.raw`\bwhat (?:would|do) you (?:think|suggest|recommend|advise)\b|\bwhat would you (?:do|use|pick|choose)\b`,
  String.raw`\bwhat(?:'s| is) the (?:best|optimal|right|expected|intended|ideal|correct) (?:way|approach|solution|complexity|method)\b`,
  String.raw`\bis there (?:a|an|any|some) (?:trick|pattern|catch|shortcut|known (?:algorithm|technique|approach|pattern|trick)|standard (?:way|approach|algorithm|technique)|clever (?:way|idea))\b`,
  String.raw`\b(?:any|some|a few|your) (?:suggestions?|advice|recommendations?|tips?)\b`,
  String.raw`\b(?:is|was) (?:this|it) (?:similar to|related to|a variant of|a variation of|a version of|a classic|a known|a standard)\b`,
].join('|'));

const ABOUT_COMPLEXITY = /\b(?:(?:time|space|memory) complexit(?:y|ies)|complexity|big o|o of [a-z0-9]|run ?time|efficient(?:ly)?|efficiency|optimal|optimi[sz]\w*|fast enough|faster|how fast|too slow|performance|brute force)\b/;

// A plan told in the first person…
const OWN_PLAN = /\b(?:i|we)(?:'ll| will| would|'d| can| could| am going to|'m going to| are going to| want to| plan to| think i(?:'ll| can| should| will| would)?)? (?:(?:just|can|could|then|first|simply|only|also) )*(?:use|go through|iterate|loop|keep|track|store|remember|sort|scan|check|compare|move|maintain|count|save|put|build|start (?:with|from|at)|walk|slide|shrink|expand|look at|record|update)\b/;
// …or told as a thought ("I was thinking of keeping a count", "my idea is to…")…
const OWN_IDEA = /\b(?:i|we)(?:'m| am| was| were|'re| are|'ve been| have been) (?:thinking|planning|considering|going|trying|hoping)(?: of| about| to)?\b|\bmy (?:idea|plan|thought|guess) (?:is|was|would be)\b/;
// …followed by a request to judge it.
const JUDGE_IT = /\b(?:is|does|would|will|did) (?:that|this|it) (?:be |sound )?(?:right|ok(?:ay)?|correct|fine|good|work|make sense|acceptable|enough|reasonable|what you (?:want|expect|are looking for))\b|\b(?:right|correct|ok(?:ay)?|yes|no|or not)$/;

const JUDGEMENT_AFTER_TERM = String.raw`(?: here| for this(?: problem| one)?| in this case| approach| solution)?(?: (?:be|going to|gonna))* (?:work|help|ok(?:ay)?|fine|allowed(?! to)|enough|a good idea|the right|better|good|efficient|optimal|acceptable|make sense|suitable|appropriate|necessary|needed|required|overkill|too slow|fast enough|what you (?:want|expect))\b`;
const WHAT_ABOUT = /\b(?:how|what) about (?:(?:if )?(?:i|we) |using |trying |with )?/;
// "should the window shrink", "does the left pointer jump": how a technique's parts behave.
const MOVES = String.raw`(?:shrink|grow|expand|move|moves|jump|jumps|slide|slides|reset|skip|start|stay|go back|contain|hold|store|keep|track|be updated|update)`;

/** A question about a part of the problem's input, where a technique word may just name that part. */
const ABOUT_INPUT = /^(?:(?:ok(?:ay)?|so|and|also|um|uh|one more question|quick question) )*(?:is|are|does|do|can|will|could|may|must|might|was|were) (?:the |each |every |all |all the |this |that |these |those |an? |my |our )?(?:[a-z]+ )?(?:input|inputs|array|arrays|list|lists|string|strings|number|numbers|value|values|element|elements|character|characters|letter|letters|index|indices|indexes|key|keys|node|nodes|matrix|grid|word|words|output|result|answer)\b/;

export function asksAboutInput(question: string): boolean {
  return ABOUT_INPUT.test(flat(question));
}

const FIRST_PERSON = /\b(?:i|we|my|our|me|i'm|i'll|i'd|i've|we're|we'll|we'd)\b/;
const SAFE_FIRST_PERSON = new RegExp(
  String.raw`\b(?:(?:should|shall|can|could|may|must|do|would|will|did|am|are) )?(?:(?:you|they) (?:want|expect|need|like) (?:me|us)|i|we)(?:'m| am| are|'re)? ${FILL}(?:(?:need|have|am supposed|supposed|allowed|expected|asked|going|want|free)? ?to )?${FILL}${SAFE_VERB}\b`,
  'g',
);
const IS_IT_JUDGED = new RegExp(`${IS_IT_OK}(?!${SAFE_VERB}\\b)`);

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `avoid` as given, minus entries too short or too empty to match on. */
function usable(avoid: readonly string[]): string[] {
  const out = new Set<string>();
  for (const term of avoid) {
    const f = flat(term);
    if (f.length >= 3 && /[a-z]/.test(f)) out.add(f);
  }
  return [...out];
}

interface Smell {
  /** Technique names and multi-word hidden terms: nobody says these without meaning the approach. */
  named: string[];
  /** Everyday words that may or may not be about a technique ("set", "sorted", "count"). */
  weak: string[];
}

function smell(text: string, hidden: HiddenNotes): Smell {
  const avoid = usable(hidden.avoid);
  const named = termsNamed(text, [...TECHNIQUE_NAMES, ...avoid.filter((term) => term.includes(' '))], hidden.notes);
  const weak = termsNamed(text, [...TECHNIQUE_WORDS, ...avoid.filter((term) => !term.includes(' '))], hidden.notes);
  return { named: [...new Set(named)], weak: [...new Set(weak)].filter((term) => !named.includes(term)) };
}

/**
 * "would a set work", "is sorting allowed": a technique word with a verdict asked right after it.
 * "should the window shrink": how one of its parts behaves.
 */
function asksVerdictOn(q: string, hidden: HiddenNotes): boolean {
  const terms = [...TECHNIQUE_NAMES, ...TECHNIQUE_WORDS, ...usable(hidden.avoid)].map(flat).filter(Boolean);
  const term = `(?:${[...new Set(terms)].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})(?:s|es|ing|ed)?`;
  if (new RegExp(`\\b${term}${JUDGEMENT_AFTER_TERM}`).test(q)) return true;
  return new RegExp(`\\b(?:should|does|do|would|will|can|must|shall) (?:the|my|our|this|that|each|a|an) (?:[a-z]+ )?${term} (?:(?:only|just|always|also|ever|then|now|first) )*${MOVES}\\b`).test(q);
}

export function questionKind(question: string, hidden: HiddenNotes): QuestionKind {
  const q = flat(question);
  if (!q) return 'plain';
  const found = smell(q, hidden);
  if (found.named.length > 0) return 'approach';
  if (ASKS_TO_PLAN.test(q) && !SORT_THE_OUTPUT.test(q) && !(NOT_A_TECHNIQUE.test(q) && found.weak.length === 0)) return 'approach';
  if (ABOUT_AN_IDEA.test(q) || ABOUT_COMPLEXITY.test(q)) return 'approach';
  const stated = extractComplexity(question);
  if (stated.time !== null || stated.space !== null) return 'approach';
  if ((OWN_PLAN.test(q) || OWN_IDEA.test(q)) && JUDGE_IT.test(q)) return 'approach';
  if (asksVerdictOn(q, hidden)) return 'approach';
  if (found.weak.length > 0 && (WHAT_ABOUT.test(q) || JUDGE_IT.test(q))) return 'approach';
  if (found.weak.length > 0 || IS_IT_JUDGED.test(q)) return 'technique';
  if (FIRST_PERSON.test(q.replace(SAFE_FIRST_PERSON, ' '))) return 'personal';
  return 'plain';
}

// ---- the answer -----------------------------------------------------------------------------

const SUGGESTS = new RegExp([
  String.raw`\b(?:approach(?:es)?|idea|strategy|method|algorithm|technique|data structures?|efficient(?:ly)?|efficiency|optimal|optimi[sz]\w*|suitable|reasonable|sensible|hint|faster|slower|too slow|fast enough|brute force|speed|performance|enough|sufficient|overkill)\b`,
  String.raw`\bon the right (?:track|path)\b|\bright direction\b`,
  String.raw`\b(?:would|will|should|could|might|may|does|can) (?:also |definitely |certainly |probably )?(?:work|help|do the job)\b|\bworks\b|\bmakes sense\b`,
  // A verdict dressed as an assumption: "Assume it will not simplify the problem."
  String.raw`\b(?:simplif\w*|easier|harder|simpler|useful|helpful|unnecessary|necessary|needed|no need|pointless|worth it|worthwhile|redundant|wasteful)\b`,
  String.raw`\bsounds? (?:good|right|fine|reasonable|great|like)\b|\b(?:good|great|nice|solid|smart|clever) (?:idea|start|thinking|plan|choice|call|instinct|way|thought|point)\b`,
  String.raw`\byou (?:could|might|may|should|can|will|would|need to|have to|want to|'ll|'d)(?: (?:also|just|simply|always|want to|need to|have to|probably|definitely))* (?:use|try|consider|think|start|keep|store|track|look|sort|iterate|loop|go|scan|check|compare|maintain|remember|count)\b`,
  String.raw`\btry (?:to|using|a|an|the|it)\b|\bconsider (?:using|a|an|the|how|what)\b|\bthink about\b|\bhave you (?:thought|considered|tried)\b|\bwhat if you\b|\bhow about\b|\bwhy not\b`,
  String.raw`\bi(?:'d| would) (?:suggest|recommend|use|go)\b|\bgo ahead\b|\bgo for it\b|\bfeel free\b`,
].join('|'));
const COMPLEXITY = /\bo\s*\(|\bbig o\b|\bo of [a-z0-9]\b|\b(?:time|space) complexit|\b(?:linear|constant|quadratic|logarithmic|exponential) (?:time|space)\b/i;

const LEAD_IN = /^(?:(?:yes|yeah|yep|yup|no|nope|sure|correct|right|exactly|absolutely|definitely|certainly|indeed|ok(?:ay)?|of course|good question|great question|that's (?:right|correct|true)|that is (?:right|correct|true)|it is|it does|it can|it will|they are|they can|you can|you may|you do|i think so) ?)+/;
const AFFIRM_LED = /^(?:yes|yeah|yep|yup|no|nope|sure|correct|right|exactly|absolutely|definitely|certainly|indeed|of course|not (?:really|necessarily|quite|exactly)|that(?:'s| is| would be| will be| should be)|it(?:'s| is| would be| should be) (?:fine|ok(?:ay)?|good|possible|allowed|not)|you (?:can|could|should|may|must|might|don't|do not|cannot|can't|shouldn't|will|won't|need|have|are))\b/;
const DEFLECTS = /\bhear your (?:thinking|thoughts|reasoning|idea)\b|\bwhat do you think\b|\bwalk me through\b|\byour (?:call|choice|decision)\b|\byou tell me\b|\bup to you\b|\bwhat(?:'d| would) you assume\b/;
// Words that pass a verdict without saying anything about the problem.
const VERDICT_WORDS = new Set(['right', 'correct', 'true', 'fine', 'ok', 'okay', 'good', 'great', 'sure', 'exactly', 'possible', 'allowed', 'case']);

/** True when a model chose to deflect by itself, in whatever words. */
export function deflects(answer: string): boolean {
  return DEFLECTS.test(flat(answer));
}

/** True when the answer opens with a yes or a no, in any of its spoken forms. */
export function affirmLed(answer: string): boolean {
  return AFFIRM_LED.test(flat(answer));
}

/**
 * Why a model's answer must not be spoken, or null when it only states facts. A hidden term
 * (technique name or `avoid` entry) may appear only when the notes use it and the candidate asked
 * about it: "No, the list is not sorted." answers "is the list sorted?", nothing else.
 */
export function answerProblem(answer: string, hidden: HiddenNotes, question = ''): string | null {
  const a = flat(answer);
  if (!a) return 'empty';
  const secret = termsNamed(a, [...TECHNIQUE_NAMES, ...usable(hidden.avoid)]);
  // An everyday word the candidate used about the input ("is the input sorted") may come back.
  const echoed = asksAboutInput(question) ? termsNamed(question, TECHNIQUE_WORDS) : [];
  const leaked = [
    ...secret.filter((term) => termsNamed(hidden.notes, [term]).length === 0 || termsNamed(question, [term]).length === 0),
    ...termsNamed(a, TECHNIQUE_WORDS, hidden.notes).filter((term) => !echoed.includes(term)),
  ];
  if (leaked.length > 0) return `names ${leaked[0] ?? 'a technique'}`;
  if (SUGGESTS.test(a)) return 'judges or suggests an idea';
  const stated = extractComplexity(answer);
  if (COMPLEXITY.test(answer) || stated.time !== null || stated.space !== null) return 'states a complexity';
  // "Yes." or "That's right." alone commits to whatever was asked; a fact from the notes says more.
  const substance = contentStems(a.replace(LEAD_IN, '')).filter((word) => !VERDICT_WORDS.has(word));
  if (substance.length === 0) return 'says only yes or no';
  return null;
}
