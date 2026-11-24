// classifyUtterance: what did the candidate just do? Runs on every finished utterance and decides
// whether the interviewer should respond at all, so a wrong 'question' is the costly mistake:
// it makes the interviewer interrupt someone who was only thinking aloud.

import { FILLER_WORDS, LAYER1_CATEGORIES, UTTERANCE_CATEGORIES as ALL_CATEGORIES } from '@/contracts';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { extractComplexity } from '../complexity';
import { enumValue, extractObject, list, textList } from '../json';
import { clipMiddle, packTurns, sections } from '../packer';
import { arr, obj, oneOf, str } from '../schema';
import { contentStems, flat, hasPhrase, stems, words } from '../text';
import {
  asksAboutCode, asksForAMoment, asksForHint, asksForSlower, asksForTime, asksHowToSay, asksToRepeat, asksWhatYouMean, checksIdea, fillerOnly,
  hasEdgeCue, isSmallTalk, opensAsQuestion, plausible, probablyDone, proposesApproach, questionCue, restatesProblem, saysDone, saysStartCoding,
  saysStuck, smallTalkAfterFalseStart, soundsFrustrated, soundsLikeApproach, soundsLikeTracing, stepsThroughValues, willRunFirst,
} from './cues';
import type { TaskSpec } from './types';

// The model keeps the iteration-1 label set. The v0.3 layer-1 categories (codeQuestion, checkIdea,
// clarifyLast, willRun) come from the cue prefilter alone: that model call left the live path, and
// the brain (interviewerTurn) returns them itself.
const UTTERANCE_CATEGORIES: readonly UtteranceCategory[] = ALL_CATEGORIES.filter((c) => !LAYER1_CATEGORIES.includes(c));

type In = TaskIO['classifyUtterance']['in'];
type Out = TaskIO['classifyUtterance']['out'];

const PENDING_TEXT: Record<PendingAsk, string> = {
  approach: 'their approach',
  timeComplexity: 'the time complexity',
  spaceComplexity: 'the space complexity',
  complexity: 'the time and space complexity',
  confirmComplexity: 'whether they stand by the complexity they gave',
  walkthrough: 'a walk through their code with an example',
  failingInput: 'what their code returns for one input',
  optimize: 'a better approach',
  otherCases: 'other cases they would test',
  followUp: 'an answer to a follow-up question',
  checkIn: 'where they are stuck',
  selfAssess: 'how they think the interview went',
  questions: 'whether they have questions for the interviewer',
};

const SYSTEM = `You label what a candidate just said in a coding interview. They think out loud, and the text comes from speech recognition, so punctuation may be missing.

Categories:
question: asks the interviewer something about the problem, its rules or its inputs
approach: proposes a way to solve it: an algorithm, a data structure, the steps
complexity: states time or space cost
edgeCase: raises a special or tricky input
tracing: steps through an example and says the values along the way
startCoding: says they will start writing code now, or asks to
thinking: thinks aloud, repeats the problem in their own words, or narrates the code being typed
done: says the solution is finished
stuck: is stuck or asks for a hint
repeat, slower, timeAsk, howToSay: asks the interviewer to repeat, to slow down, how much time is left, or how to say something in English
answer: gives what the interviewer is waiting for
smallTalk: greeting, thanks, "okay"
unsure: a question they may be asking themself ("hmm what if", "I wonder")

Rules:
- If the interviewer is waiting for something and the utterance gives it: "answer". A new question is still "question".
- Saying what the problem asks for is "thinking", not "approach". While coding, saying what the code does is "thinking".
- A sentence that asks the interviewer for a fact is "question" even without a question mark.
- "also": other categories the utterance covers, or []. "edgeIds": ids from the edge case list that it raises or asks about, or [].

Reply with JSON only: {"category": "...", "also": [], "edgeIds": []}

Examples:
[waiting: nothing | coding: no] "do the numbers fit in a normal integer" -> {"category":"question","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "okay I see and the negative numbers are they allowed" -> {"category":"question","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "hmm what if the list has only one element" -> {"category":"unsure","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "so basically I have to find two numbers that add up to the target" -> {"category":"thinking","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "right so the output is the two positions not the values" -> {"category":"thinking","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "I could sort the array first and then move two pointers from both ends that is O of n log n" -> {"category":"approach","also":["complexity"],"edgeIds":[]}
[waiting: nothing | coding: yes] "now I loop over the array and put each value into the map" -> {"category":"thinking","also":[],"edgeIds":[]}
[waiting: nothing | coding: yes] "alright that should be everything" -> {"category":"done","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "is it fine if I start typing the code now" -> {"category":"startCoding","also":[],"edgeIds":[]}
[waiting: nothing | coding: yes] "I really do not see how to continue from here" -> {"category":"stuck","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "this would take n squared steps in the worst case" -> {"category":"complexity","also":[],"edgeIds":[]}
[waiting: the time complexity | coding: no] "it is linear because we visit every node once" -> {"category":"answer","also":["complexity"],"edgeIds":[]}
[waiting: how they think the interview went | coding: yes] "not bad I think but I forgot to test it" -> {"category":"answer","also":[],"edgeIds":[]}
[waiting: an answer to a follow-up question | coding: no] "can I assume the numbers fit in memory" -> {"category":"question","also":[],"edgeIds":[]}
[waiting: nothing | coding: yes | edge cases: empty = empty array] "what about an empty array we should return minus one there" -> {"category":"edgeCase","also":[],"edgeIds":["empty"]}
[waiting: nothing | coding: yes] "let me check with one two three the sum becomes six so it returns true" -> {"category":"tracing","also":[],"edgeIds":[]}`;

const SCHEMA = obj({
  category: oneOf(UTTERANCE_CATEGORIES),
  also: arr(oneOf(UTTERANCE_CATEGORIES)),
  edgeIds: arr(str()),
});

/** Edge cases whose keyword phrases appear in the utterance. */
function edgeIdsByKeyword(input: In): string[] {
  // Spoken "negative one" is the bank's "minus one".
  const said = stems(flat(input.utterance).replace(/\b(?:the )?negative one\b/g, 'minus one'));
  return input.edgeCases.filter((edge) => edge.keywords.some((k) => hasPhrase(said, k))).map((edge) => edge.id);
}

/**
 * The model may name an edge case the keywords missed, but only when the utterance shares a word
 * that belongs to that edge case alone ("identical", not "character"). A tick the candidate never
 * earned is worse than a miss, so an unsupported id is dropped.
 */
function corroborated(input: In, modelIds: readonly string[]): string[] {
  if (modelIds.length === 0) return [];
  const said = new Set(contentStems(input.utterance));
  const wordsOf = input.edgeCases.map((edge) => new Set(contentStems(`${edge.label} ${edge.keywords.join(' ')}`)));
  return input.edgeCases
    .filter((edge, i) => modelIds.includes(edge.id) && [...(wordsOf[i] ?? [])].some((w) =>
      w.length >= 4 && said.has(w) && wordsOf.every((other, j) => j === i || !other.has(w))))
    .map((edge) => edge.id);
}

function ordered(categories: Iterable<UtteranceCategory>, primary: UtteranceCategory): UtteranceCategory[] {
  const set = new Set(categories);
  set.delete(primary);
  return UTTERANCE_CATEGORIES.filter((c) => set.has(c));
}

/** Fills the fields that are computed, not guessed: big-O values, edge ids, and what follows from them. */
function assemble(category: UtteranceCategory, also: readonly UtteranceCategory[], modelEdgeIds: readonly string[], input: In): Out {
  const stated = extractComplexity(input.utterance, input.pending);
  const extra = new Set<UtteranceCategory>(also);
  if (stated.time !== null || stated.space !== null) extra.add('complexity');
  // The done veto: "I'm done… let me run it first" is not done.
  if (category !== 'willRun' && saysDone(input.utterance) && input.pending !== 'selfAssess' && input.pending !== 'questions') extra.add('done');
  const edgeIds = [...new Set([...edgeIdsByKeyword(input), ...corroborated(input, modelEdgeIds)])];
  return { category, also: ordered(extra, category), time: stated.time, space: stated.space, edgeIds };
}

/** How long a "let me think" may be and still be nothing but a request for quiet. */
const MOMENT_MAX_WORDS = 9;
/** Longer than this, a stated complexity is part of something bigger that a model should read. */
const SHORT_CLAIM_MAX_WORDS = 16;

/** "Let me think for a second": says nothing yet, whatever the interviewer is waiting for. */
function onlyBuyingTime(input: In): boolean {
  const u = input.utterance;
  if (!asksForAMoment(u) || words(u).length > MOMENT_MAX_WORDS) return false;
  const stated = extractComplexity(u, input.pending);
  return stated.time === null && stated.space === null;
}

/** The interviewer asked for an idea: an idea in reply is judged as one, not just noted as "answered". */
const wantsAnIdea = (pending: PendingAsk | null): boolean => pending === 'approach' || pending === 'optimize';

function ruleCategory(input: In): UtteranceCategory {
  const u = input.utterance;
  const cue = questionCue(u);
  // "Can I start coding?" is a request to start, not a clarifying question.
  if (!input.coding && saysStartCoding(u) && (input.pending === null || wantsAnIdea(input.pending))) return 'startCoding';
  if (onlyBuyingTime(input) || asksForAMoment(u)) return 'thinking';
  if (input.pending !== null) {
    if (cue === 'direct') return 'question';
    if (cue === 'self') return 'unsure';
    // "Okay" is not the answer yet, except to "are you sure?".
    if (isSmallTalk(u) && input.pending !== 'confirmComplexity' && input.pending !== 'questions' && input.pending !== 'selfAssess') return 'smallTalk';
    if (wantsAnIdea(input.pending) && soundsLikeApproach(u)) return 'approach';
    return 'answer';
  }
  if (saysStuck(u)) return 'stuck';
  if (cue === 'direct') return 'question';
  if (cue === 'self') return 'unsure';
  if (probablyDone(u)) return 'done';
  if (soundsLikeTracing(u)) return 'tracing';
  const stated = extractComplexity(u, null);
  if (stated.time !== null || stated.space !== null) return (!input.coding || proposesApproach(u)) && soundsLikeApproach(u) ? 'approach' : 'complexity';
  if (hasEdgeCue(u) && edgeIdsByKeyword(input).length > 0) return 'edgeCase';
  if (isSmallTalk(u)) return 'smallTalk';
  // While typing, "I'll use a map here" is narration, not a proposal to discuss.
  if (soundsLikeApproach(u)) return input.coding && !proposesApproach(u) ? 'thinking' : 'approach';
  return 'thinking';
}

/** What else the utterance does, by cue. Only used when no model labelled it. */
function ruleAlso(category: UtteranceCategory, input: In): UtteranceCategory[] {
  const u = input.utterance;
  const also: UtteranceCategory[] = [];
  if (category === 'answer') {
    if (saysStuck(u)) also.push('stuck');
    // The same tracing cue as for an approach: "dp5 is one, dp10 is one" in an answer is a traced example too.
    if (soundsLikeTracing(u) || stepsThroughValues(u)) also.push('tracing');
    if (wantsAnIdea(input.pending) && soundsLikeApproach(u)) also.push('approach');
  }
  if (category === 'startCoding' && soundsLikeApproach(u)) also.push('approach');
  if (category === 'approach' && (soundsLikeTracing(u) || stepsThroughValues(u))) also.push('tracing');
  return also;
}

/** Pending questions to which a plain "yeah" is the answer. */
const YES_ANSWERS: readonly (PendingAsk | null)[] = ['confirmComplexity', 'questions', 'selfAssess'];

function prefilter(input: In): Out | null {
  const u = input.utterance;
  if (!u.trim()) return assemble('thinking', [], [], input);
  // A filler-only turn has no side effect at all: no answer, no edge, no complexity.
  if (fillerOnly(u, FILLER_WORDS)) return { category: 'smallTalk', also: [], time: null, space: null, edgeIds: [] };
  if (asksForSlower(u)) return assemble('slower', [], [], input);
  if (asksToRepeat(u)) return assemble('repeat', [], [], input);
  if (asksWhatYouMean(u)) return assemble('clarifyLast', [], [], input);
  if (willRunFirst(u)) return assemble('willRun', [], [], input);
  if (asksForTime(u)) return assemble('timeAsk', [], [], input);
  if (asksHowToSay(u)) return assemble('howToSay', [], [], input);
  // After "How do you think it went?" or "Any questions for me?", "I'm done" answers that
  // question; it does not announce finished code.
  if (saysDone(u) && input.pending !== 'selfAssess' && input.pending !== 'questions') return assemble('done', [], [], input);
  if (asksAboutCode(u)) return assemble('codeQuestion', [], [], input);
  if (checksIdea(u)) return assemble('checkIdea', soundsLikeApproach(u) && (!input.coding || proposesApproach(u)) ? ['approach'] : [], [], input);
  if (soundsFrustrated(u) && questionCue(u) === 'none') return { category: 'thinking', also: [], time: null, space: null, edgeIds: [] };
  if (asksForHint(u)) return assemble('stuck', [], [], input);
  if (onlyBuyingTime(input)) return assemble('thinking', [], [], input);
  if (smallTalkAfterFalseStart(u) && !YES_ANSWERS.includes(input.pending)) return assemble('smallTalk', [], [], input);
  // "Can I start coding?" opens like a question too, and a model tells the two apart better.
  if (opensAsQuestion(u) && !saysStartCoding(u) && !asksForAMoment(u)) return assemble('question', [], [], input);
  return shortClaim(input);
}

/** "so this one runs in o of n log n time i think": a complexity and nothing else. */
function shortClaim(input: In): Out | null {
  const u = input.utterance;
  if (words(u).length > SHORT_CLAIM_MAX_WORDS || questionCue(u) !== 'none') return null;
  const stated = extractComplexity(u, input.pending);
  if (stated.time === null && stated.space === null) return null;
  // With an idea, an example or a finished solution in the same breath, the label is not ours to pick.
  if (soundsLikeApproach(u) || soundsLikeTracing(u) || probablyDone(u) || saysStuck(u)) return null;
  if (input.pending === null) return assemble('complexity', [], [], input);
  return wantsAnIdea(input.pending) ? null : assemble('answer', [], [], input);
}

/** Labels a model gives to plain talk. Under a pending question, plain talk is the answer. */
const PLAIN_TALK: readonly UtteranceCategory[] = ['thinking', 'unsure', 'approach', 'complexity'];

/**
 * Keeps the model away from the costly mistakes: interrupting someone who was thinking aloud,
 * ignoring a direct question, reacting to a restated problem as if it were an idea, missing the
 * reply to its own question, and acting ("done", "stuck", "repeat", a traced example) on nothing.
 */
function guard(model: UtteranceCategory, input: In): UtteranceCategory {
  const u = input.utterance;
  let category = model;
  if (category === 'answer' && input.pending === null) category = ruleCategory(input);
  if (!plausible(category, u)) category = ruleCategory(input);

  const cue = questionCue(u);
  // "unsure" means "might be a question". With nothing question-like in the words, it is not.
  if (category === 'unsure' && cue === 'none') category = ruleCategory(input);
  if (category === 'question' && cue !== 'direct') {
    // Not phrased as a question: what the words clearly are wins; otherwise offer the chip.
    const byRule = cue === 'self' ? 'unsure' : ruleCategory(input);
    category = byRule === 'thinking' ? 'unsure' : byRule;
  }
  if ((category === 'thinking' || category === 'smallTalk') && cue === 'direct') category = 'unsure';
  // A question to themself gets the chip, not an interruption and not a tick.
  if (cue === 'self' && (category === 'edgeCase' || category === 'thinking')) category = 'unsure';

  if (input.pending !== null && cue === 'none') {
    if (onlyBuyingTime(input)) return 'thinking';
    if (category === 'smallTalk' && input.pending === 'confirmComplexity') return 'answer';
    if (PLAIN_TALK.includes(category) && !(category === 'approach' && wantsAnIdea(input.pending))) return 'answer';
    return category;
  }
  if (category === 'approach') {
    // While typing, "I'll use a map here" is narration, not a proposal to discuss.
    if (input.coding) return 'thinking';
    if (restatesProblem(u) && !soundsLikeApproach(u)) return 'thinking';
  }
  if (category === 'thinking' && cue === 'none') {
    const stated = extractComplexity(u, input.pending);
    if ((stated.time !== null || stated.space !== null) && !input.coding) return 'complexity';
  }
  return category;
}

export const classifyUtterance: TaskSpec<'classifyUtterance'> = {
  name: 'classifyUtterance',
  system: SYSTEM,
  schema: SCHEMA,

  buildPrompt(input) {
    const edges = input.edgeCases.map((e) => `${e.id} = ${e.label}`).join('; ');
    const header = [
      `waiting: ${input.pending ? PENDING_TEXT[input.pending] : 'nothing'}`,
      `coding: ${input.coding ? 'yes' : 'no'}`,
      edges ? `edge cases: ${clipMiddle(edges, 600)}` : null,
    ].filter(Boolean).join(' | ');
    const recent = packTurns(input.recent, { maxTurns: 4, maxTokens: 220 });
    return sections(
      recent && `Recent conversation:\n${recent}`,
      `[${header}] "${clipMiddle(input.utterance.trim().replace(/\s+/g, ' '), 1600)}" ->`,
    );
  },

  parse(raw, input) {
    const out = extractObject(raw);
    const category = enumValue(out.category, UTTERANCE_CATEGORIES, 'category');
    const also = list(out.also)
      .filter((c): c is UtteranceCategory => UTTERANCE_CATEGORIES.includes(c as UtteranceCategory))
      .filter((c) => plausible(c, input.utterance));
    const settled = guard(category, input);
    // What the reply also was still counts: a traced example under "walk me through it" earns its tick.
    const kept = settled === 'answer' && (category === 'tracing' || category === 'edgeCase' || category === 'complexity') ? [category] : [];
    return assemble(settled, [...also, ...kept], textList(out.edgeIds), input);
  },

  rule(input) {
    const certain = prefilter(input);
    if (certain) return certain;
    const category = ruleCategory(input);
    return assemble(category, ruleAlso(category, input), [], input);
  },

  prefilter,
};
