// classifyUtterance: what did the candidate just do? Runs on every finished utterance and decides
// whether the interviewer should respond at all, so a wrong 'question' is the costly mistake:
// it makes the interviewer interrupt someone who was only thinking aloud.

import { UTTERANCE_CATEGORIES } from '@/contracts';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { extractComplexity } from '../complexity';
import { enumValue, extractObject, list, textList } from '../json';
import { clipMiddle, packTurns, sections } from '../packer';
import { arr, obj, oneOf, str } from '../schema';
import { contentStems, hasPhrase, stems } from '../text';
import {
  asksForAMoment, asksForSlower, asksForTime, asksHowToSay, asksToRepeat, hasEdgeCue, isSmallTalk, plausible, probablyDone, questionCue,
  saysDone, saysStartCoding, saysStuck, soundsLikeApproach, soundsLikeTracing,
} from './cues';
import type { TaskSpec } from './types';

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
question: asks the interviewer about the problem or its rules
approach: proposes or explains how to solve it
complexity: states time or space cost
edgeCase: raises a special or tricky input
tracing: walks an example through the idea or the code
startCoding: says they will start writing code now, or asks to
thinking: thinks aloud or narrates the code they are typing; not said to the interviewer
done: says the solution is finished
stuck: is stuck or asks for a hint
repeat, slower, timeAsk, howToSay: asks the interviewer to repeat, to slow down, how much time is left, or how to say something in English
answer: gives what the interviewer is waiting for
smallTalk: greeting, thanks, "okay"
unsure: may be a question for the interviewer, may be thinking aloud

Rules:
- If the interviewer is waiting for something and the utterance gives it: "answer". A new question is still "question".
- A question to themself ("hmm what if", "I wonder") is "unsure". Torn between "question" and "thinking": "unsure".
- "also": other categories the utterance covers, or []. "edgeIds": ids from the edge case list that it raises or asks about, or [].

Reply with JSON only: {"category": "...", "also": [], "edgeIds": []}

Examples:
[waiting: nothing | coding: no] "do the numbers fit in a normal integer" -> {"category":"question","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "hmm what if the list has only one element" -> {"category":"unsure","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "so basically I have to find two numbers that add up to the target" -> {"category":"thinking","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "I could sort the array first and then move two pointers from both ends that is O of n log n" -> {"category":"approach","also":["complexity"],"edgeIds":[]}
[waiting: nothing | coding: yes] "now I loop over the array and put each value into the map" -> {"category":"thinking","also":[],"edgeIds":[]}
[waiting: nothing | coding: yes] "alright that should be everything" -> {"category":"done","also":[],"edgeIds":[]}
[waiting: nothing | coding: no] "is it fine if I start typing the code now" -> {"category":"startCoding","also":[],"edgeIds":[]}
[waiting: nothing | coding: yes] "I really do not see how to continue from here" -> {"category":"stuck","also":[],"edgeIds":[]}
[waiting: the time complexity | coding: no] "it is linear because we visit every node once" -> {"category":"answer","also":["complexity"],"edgeIds":[]}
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
  const said = stems(input.utterance);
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
  if (saysDone(input.utterance) && input.pending !== 'selfAssess' && input.pending !== 'questions') extra.add('done');
  const edgeIds = [...new Set([...edgeIdsByKeyword(input), ...corroborated(input, modelEdgeIds)])];
  return { category, also: ordered(extra, category), time: stated.time, space: stated.space, edgeIds };
}

function ruleCategory(input: In): UtteranceCategory {
  const u = input.utterance;
  const cue = questionCue(u);
  // "Can I start coding?" is a request to start, not a clarifying question.
  if (!input.coding && saysStartCoding(u) && (input.pending === null || input.pending === 'approach' || input.pending === 'optimize')) return 'startCoding';
  if (asksForAMoment(u)) return 'thinking';
  if (input.pending !== null) {
    if (cue === 'direct') return 'question';
    if (cue === 'self') return 'unsure';
    return 'answer';
  }
  if (saysStuck(u)) return 'stuck';
  if (cue === 'direct') return 'question';
  if (cue === 'self') return 'unsure';
  if (probablyDone(u)) return 'done';
  if (soundsLikeTracing(u)) return 'tracing';
  const stated = extractComplexity(u, null);
  if (stated.time !== null || stated.space !== null) return !input.coding && soundsLikeApproach(u) ? 'approach' : 'complexity';
  if (hasEdgeCue(u) && edgeIdsByKeyword(input).length > 0) return 'edgeCase';
  if (isSmallTalk(u)) return 'smallTalk';
  // While typing, "I'll use a map here" is narration, not a proposal to discuss.
  if (soundsLikeApproach(u)) return input.coding ? 'thinking' : 'approach';
  return 'thinking';
}

/** What else the utterance does, by cue. Only used when no model labelled it. */
function ruleAlso(category: UtteranceCategory, input: In): UtteranceCategory[] {
  const u = input.utterance;
  const also: UtteranceCategory[] = [];
  if (category === 'answer') {
    if (saysStuck(u)) also.push('stuck');
    if (soundsLikeTracing(u)) also.push('tracing');
    if (soundsLikeApproach(u)) also.push('approach');
  }
  if (category === 'startCoding' && soundsLikeApproach(u)) also.push('approach');
  return also;
}

function prefilter(input: In): Out | null {
  const u = input.utterance;
  if (!u.trim()) return assemble('thinking', [], [], input);
  if (asksForSlower(u)) return assemble('slower', [], [], input);
  if (asksToRepeat(u)) return assemble('repeat', [], [], input);
  if (asksForTime(u)) return assemble('timeAsk', [], [], input);
  if (asksHowToSay(u)) return assemble('howToSay', [], [], input);
  // After "How do you think it went?" or "Any questions for me?", "I'm done" answers that
  // question; it does not announce finished code.
  if (saysDone(u) && input.pending !== 'selfAssess' && input.pending !== 'questions') return assemble('done', [], [], input);
  return null;
}

/**
 * Keeps the model away from the costly mistakes: interrupting someone who was thinking aloud,
 * ignoring a direct question, and acting ("done", "stuck", "repeat") on nothing.
 */
function guard(category: UtteranceCategory, input: In): UtteranceCategory {
  if (category === 'answer' && input.pending === null) return ruleCategory(input);
  if (!plausible(category, input.utterance)) return ruleCategory(input);
  const cue = questionCue(input.utterance);
  if (category === 'question' && cue !== 'direct') return 'unsure';
  if ((category === 'thinking' || category === 'smallTalk') && cue === 'direct') return 'unsure';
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
    return assemble(guard(category, input), also, textList(out.edgeIds), input);
  },

  rule(input) {
    const certain = prefilter(input);
    if (certain) return certain;
    const category = ruleCategory(input);
    return assemble(category, ruleAlso(category, input), [], input);
  },

  prefilter,
};
