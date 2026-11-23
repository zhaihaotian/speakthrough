// answerClarification: answer one clarifying question from the hidden notes. It reveals only the
// fact that was asked about and never the approach. The task is not even given the approach list.

import type { TaskIO } from '@/contracts';
import { extractObject, text } from '../json';
import { clipEnd, clipMiddle, packTurns, sections } from '../packer';
import { obj, str } from '../schema';
import { asSentence, contentStems, firstSentences, flat, newTechniques, stems } from '../text';
import { asksForTime } from './cues';
import type { TaskSpec } from './types';

type In = TaskIO['answerClarification']['in'];
type Out = TaskIO['answerClarification']['out'];

/** Said when the notes do not cover the question. */
export const UP_TO_YOU = "That's up to you. Tell me what you'd assume.";

const SYSTEM = `You are a coding interviewer. The candidate asked one clarifying question. Answer it from the interviewer notes.

Rules:
- Answer only what was asked, in one or two short spoken sentences. No lists, no code.
- Use the notes. Reveal only the fact that was asked about, not the other notes.
- Never suggest an approach, a data structure, an algorithm or a hint, and never say how fast the solution should be.
- If the notes do not cover it, give a reasonable assumption that starts with "Good question. Assume", or say "That's up to you. Tell me what you'd assume."
- If the candidate asks whether their idea is right or what to do next, say "I'd like to hear your thinking first."

Reply with JSON only: {"answer": "..."}

Examples (problem: merge two sorted lists of numbers)
Notes: Either list can be empty; return the other list. / Values can repeat; keep duplicates. / Each list has at most 10,000 numbers.
Question: "can one of the lists be empty" -> {"answer":"Yes, either list can be empty. In that case, return the other one."}
Question: "are there duplicate values and should I remove them" -> {"answer":"Values can repeat, and you should keep the duplicates."}
Question: "are the numbers always integers" -> {"answer":"Good question. Assume they are all integers."}
Question: "should I use two pointers here" -> {"answer":"I'd like to hear your thinking first."}`;

function timeAnswer(secLeft: number | null): string {
  if (secLeft === null) return "There's no time limit in practice mode. Take the time you need.";
  if (secLeft <= 0) return "We're at time, so let's wrap up what you have.";
  if (secLeft < 90) return 'We have about a minute left.';
  return `We have about ${Math.round(secLeft / 60)} minutes left.`;
}

// The facts arrive as plain sentences, so common clarifying questions are matched by concept:
// "how long can it be" shares no word with "at most 100,000 characters".
const CONCEPTS: { ask: RegExp; fact: RegExp }[] = [
  { ask: /\b(?:how (?:long|large|big|many|small)|length|size|maximum|max|limit|upper bound|constraints?)\b/, fact: /\b(?:at most|at least|up to|no more than|maximum|minimum|fewer than|between \d+)\b|\d{4,}/ },
  { ask: /\b(?:empty|blank|no (?:characters|elements|items|input)|zero length|none)\b|\bnull\b(?! terminat)/, fact: /\bempty\b/ },
  { ask: /\b(?:negative|minus|below zero|positive)\b/, fact: /\b(?:negative|non negative|positive)\b/ },
  { ask: /\b(?:duplicates?|repeated|same (?:value|number|element)s?|twice|distinct|unique)\b/, fact: /\b(?:duplicates?|distinct|unique|more than once|can repeat)\b/ },
  { ask: /\b(?:sorted|ordered|in order|ascending|descending)\b/, fact: /\b(?:sorted|ascending|descending|in order|ordered)\b/ },
  { ask: /\b(?:ascii|unicode|alphabet|digits?|symbols?|spaces?|special characters?|punctuation|only letters|letters only|(?:what|which) (?:kind of |kinds of |type of |types of )?characters|character set|charset)\b/, fact: /\b(?:ascii|unicode|alphabet|digits?|symbols?|only (?:lowercase|uppercase|letters))\b/ },
  { ask: /\bcase (?:in)?sensitive\b|\b(?:upper|lower) ?case\b|\bcapital|\bcase matters?\b/, fact: /\bcase (?:in)?sensitive\b|\buppercase and lowercase\b/ },
];
// "in that case", "edge case": the word "case" here says nothing about what is being asked.
const CASE_IDIOM = /\b(?:in (?:that|this|the|which) case|(?:the|a) case (?:when|where|that|of)|(?:edge|corner|special|base|worst|best|average|test) cases?)\b/g;

/**
 * The facts that best match the question, in the order the question raises them. Shared words
 * count by rarity: a word found in most facts ("string") says little about which one was asked.
 */
function bestFacts(question: string, facts: readonly string[]): string[] {
  const asked = flat(question).replace(CASE_IDIOM, ' ');
  const askedContent = new Set(contentStems(asked));
  // Word positions in the question, so two matching facts come back in the order they were asked.
  const askedOrder = stems(asked);
  if (facts.length === 0) return [];
  const factStems = facts.map((fact) => contentStems(fact));
  const frequency = new Map<string, number>();
  for (const stemsOfFact of factStems) for (const w of stemsOfFact) frequency.set(w, (frequency.get(w) ?? 0) + 1);
  const scored = facts.map((fact, i) => {
    let points = 0;
    let specific = false;
    let position = Number.MAX_SAFE_INTEGER;
    for (const w of factStems[i] ?? []) {
      if (!askedContent.has(w)) continue;
      const at = askedOrder.indexOf(w);
      const df = frequency.get(w) ?? 1;
      points += Math.log(1 + facts.length / df);
      // Specific = the word is in at most a third of the facts (or there are only one or two).
      if (df * 3 <= facts.length || facts.length <= 2) { specific = true; position = Math.min(position, at); }
    }
    const factFlat = flat(fact);
    for (const concept of CONCEPTS) {
      const hit = concept.ask.exec(asked);
      if (!hit || !concept.fact.test(factFlat)) continue;
      points += 2;
      specific = true;
      position = Math.min(position, asked.slice(0, hit.index).split(' ').filter(Boolean).length);
    }
    return { fact, points, specific, position };
  }).filter((s) => s.specific && s.points > 0).sort((a, b) => b.points - a.points);
  const top = scored[0];
  if (!top) return [];
  // A second fact only when the question clearly asked two things.
  return scored.slice(0, 2).filter((s) => s.points >= top.points * 0.5).sort((a, b) => a.position - b.position).map((s) => s.fact);
}

function rule(input: In): Out {
  if (asksForTime(input.question)) return { answer: timeAnswer(input.secLeft) };
  const facts = bestFacts(input.question, input.facts);
  if (facts.length === 0) return { answer: UP_TO_YOU };
  return { answer: facts.map(asSentence).join(' ') };
}

export const answerClarification: TaskSpec<'answerClarification'> = {
  name: 'answerClarification',
  system: SYSTEM,
  schema: obj({ answer: str() }),

  buildPrompt(input) {
    const examples = input.examples.slice(0, 3).map((e) => clipEnd(e, 200)).join('\n');
    const notes = input.facts.slice(0, 12).map((f) => `- ${clipEnd(f, 240)}`).join('\n');
    const recent = packTurns(input.recent, { maxTurns: 3, maxTokens: 180 });
    return sections(
      `Problem: ${clipEnd(input.statement, 1200)}`,
      examples && `Examples:\n${examples}`,
      `Notes:\n${notes || '- (no notes)'}`,
      input.secLeft !== null && `Time left: about ${Math.max(0, Math.round(input.secLeft / 60))} minutes`,
      recent && `Recent conversation:\n${recent}`,
      `Question: "${clipMiddle(input.question.trim().replace(/\s+/g, ' '), 800)}" ->`,
    );
  },

  parse(raw, input) {
    const answer = firstSentences(text(extractObject(raw).answer, 'answer'), 3);
    // A technique name that is in neither the question nor the notes is a hint the model made up.
    const allowed = [input.question, input.statement, ...input.facts, ...input.examples].join(' ');
    if (newTechniques(answer, allowed).length > 0) return rule(input);
    return { answer };
  },

  rule,

  // The clock is exact; a model would only paraphrase it.
  prefilter: (input) => (asksForTime(input.question) ? { answer: timeAnswer(input.secLeft) } : null),
};
