// answerClarification: answer one clarifying question from the hidden notes. It reveals only the
// fact that was asked about and never the approach: a question about an idea or a technique is
// deflected before any model sees it, and whatever a model writes is checked again before it is
// spoken (approachGuard.ts).

import type { TaskIO } from '@/contracts';
import { extractObject, text } from '../json';
import { clipEnd, clipMiddle, packTurns, sections } from '../packer';
import { obj, str } from '../schema';
import { asSentence, contentStems, firstSentences, flat, hasPhrase, stems } from '../text';
import { DEFLECTION, affirmLed, answerProblem, asksAboutInput, deflects, questionKind } from './approachGuard';
import type { HiddenNotes, QuestionKind } from './approachGuard';
import { asksForTime } from './cues';
import { narrowFact } from './factClauses';
import { impossibleFact, returnAsk, statementReturn } from './returnRule';
import { reuseAnswer } from './reuseAsk';
import { SAYS_SIGN, signFactFilter, signOnly } from './signSubject';
import type { TaskSpec } from './types';

type In = TaskIO['answerClarification']['in'];
type Out = TaskIO['answerClarification']['out'];
type Fact = In['facts'][number];

export { DEFLECTION };
/**
 * Said when the notes do not cover the question. Not "That's up to you": the owner heard that as
 * a canned brush-off (verify-acceptance m10). The session's flow uses the same words.
 */
export const UP_TO_YOU = "I'd take the simplest reading. What would you assume?";
/** How many off-limits terms the prompt lists; the guard checks all of them. */
const MAX_AVOID_IN_PROMPT = 14;

const SYSTEM = `You are a coding interviewer. The candidate asked one clarifying question. Answer it from the interviewer notes.

Rules:
- Answer only what was asked, in one or two short spoken sentences. No lists, no code.
- Use the notes. Reveal only the fact that was asked about, not the other notes.
- If the notes do not cover it, give a short reasonable assumption ("Assume they are all integers."), or say "I'd take the simplest reading. What would you assume?" Never start with "Good question".
- Never suggest, confirm or reject an approach, a data structure, an algorithm or a complexity, and never give a hint. Never use a word from the "Off limits" list, not even to agree.
- If the candidate asks whether an idea is right, which technique to use, how fast it must be or what to do next, reply exactly: "What do you think? Walk me through your reasoning."

Reply with JSON only: {"answer": "..."}

Examples (problem: merge two sorted lists of numbers)
Notes: Either list can be empty; return the other list. / Values can repeat; keep duplicates. / Each list has at most 10,000 numbers.
Off limits: two pointers, merge step, heap
Question: "can one of the lists be empty" -> {"answer":"Yes, either list can be empty. In that case, return the other one."}
Question: "are there duplicate values and should I remove them" -> {"answer":"Values can repeat, and you should keep the duplicates."}
Question: "are the numbers always integers" -> {"answer":"Assume they are all integers."}
Question: "should I use two pointers here" -> {"answer":"What do you think? Walk me through your reasoning."}
Question: "would it be fine to put everything in one list and sort it" -> {"answer":"What do you think? Walk me through your reasoning."}`;

function timeAnswer(secLeft: number | null): string {
  if (secLeft === null) return "There's no time limit in practice mode. Take the time you need.";
  if (secLeft <= 0) return "We're at time, so let's wrap up what you have.";
  if (secLeft < 90) return 'We have about a minute left.';
  return `We have about ${Math.round(secLeft / 60)} minutes left.`;
}

// The facts arrive as plain sentences, so common clarifying questions are matched by concept:
// "how long can it be" shares no word with "at most 100,000 characters".
// `sign`: the concept scores only facts about the thing the question names (signSubject.ts).
const CONCEPTS: { ask: RegExp; fact: RegExp; sign?: true }[] = [
  { ask: /\b(?:how (?:long|large|big|many|small)|length|size|maximum|max|limit|upper bound|constraints?)\b/, fact: /\b(?:at most|at least|up to|no more than|maximum|minimum|fewer than|between \d+)\b|\d{4,}/ },
  // "the largest amount" asks for the upper limit, as "the maximum amount" does; "at least 1" is not
  // it (wave 6, M4).
  { ask: /\b(?:largest|biggest|highest|greatest)\b/, fact: /\b(?:at most|up to|no more than|maximum|as (?:large|big|long|high) as)\b|\d{4,}/ },
  { ask: /\b(?:empty|blank|no (?:characters|elements|items|input)|zero length|none)\b|\bnull\b(?! terminat)/, fact: /\bempty\b/ },
  { ask: /\b(?:negative|minus|below zero|positive)\b/, fact: /\b(?:negative|non negative|positive)\b/, sign: true },
  // "can a coin be zero" is answered by "every coin value is a positive integer" (wave 6, M4).
  // When the question names its subject, a fact about that subject that says "zero" also answers
  // it: "is zero a valid amount" gets "the amount can be zero" (wave 6 review M2).
  { ask: /\bzero\b(?! ?(?:based|indexed|index|length))/, fact: /\b(?:non negative|positive)\b/, sign: true },
  { ask: /\b(?:duplicates?|repeated|same (?:value|number|element)s?|twice|distinct|unique)\b/, fact: /\b(?:duplicates?|distinct|unique|more than once|can repeat)\b/ },
  { ask: /\b(?:sorted|ordered|in order|ascending|descending)\b/, fact: /\b(?:sorted|ascending|descending|in order|ordered)\b/ },
  { ask: /\b(?:ascii|unicode|alphabet|digits?|symbols?|spaces?|special characters?|punctuation|only letters|letters only|(?:what|which) (?:kind of |kinds of |type of |types of )?characters|character set|charset)\b/, fact: /\b(?:ascii|unicode|alphabet|digits?|symbols?|only (?:lowercase|uppercase|letters))\b/ },
  { ask: /\bcase (?:in)?sensitive\b|\b(?:upper|lower) ?case\b|\bcapital|\bcase matters?\b/, fact: /\bcase (?:in)?sensitive\b|\buppercase and lowercase\b/ },
];
// "in that case", "edge case": the word "case" here says nothing about what is being asked.
const CASE_IDIOM = /\b(?:in (?:that|this|the|which) case|(?:the|a) case (?:when|where|that|of)|(?:edge|corner|special|base|worst|best|average|test) cases?)\b/g;

/**
 * The facts that best match the question, in the order the question raises them. The bank's
 * keywords count most (a longer keyword phrase counts more); shared words count by rarity: a word
 * found in most facts ("string") says little about which one was asked.
 */
function bestFacts(question: string, facts: readonly Fact[]): string[] {
  // "what if the amount equals 0": the bank's keywords spell the number.
  const asked = flat(question).replace(CASE_IDIOM, ' ').replace(/\b0\b/g, 'zero');
  const askedContent = new Set(contentStems(asked));
  // Word positions in the question, so two matching facts come back in the order they were asked.
  const askedOrder = stems(asked);
  if (facts.length === 0) return [];
  const factStems = facts.map((entry) => contentStems(entry.fact));
  const aboutSubject = signFactFilter(question, facts.map((entry) => entry.fact));
  const frequency = new Map<string, number>();
  for (const stemsOfFact of factStems) for (const w of stemsOfFact) frequency.set(w, (frequency.get(w) ?? 0) + 1);
  const scored = facts.map((entry, i) => {
    let points = 0;
    let specific = false;
    let position = Number.MAX_SAFE_INTEGER;
    for (const keyword of entry.keywords) {
      const phrase = stems(keyword);
      if (phrase.length === 0 || !hasPhrase(askedOrder, keyword)) continue;
      if (aboutSubject && signOnly(keyword) && !aboutSubject(entry.fact)) continue;
      points += 2 * phrase.length;
      specific = true;
      position = Math.min(position, askedOrder.indexOf(phrase[0] ?? ''));
    }
    // Without a keyword, one shared word ("letter") is chance: it takes two rare ones.
    let rare = 0;
    let rareAt = Number.MAX_SAFE_INTEGER;
    for (const w of factStems[i] ?? []) {
      if (!askedContent.has(w)) continue;
      const df = frequency.get(w) ?? 1;
      points += Math.log(1 + facts.length / df);
      // Rare = the word is in at most a third of the facts (or there are only one or two).
      if (df * 3 <= facts.length || facts.length <= 2) { rare += 1; rareAt = Math.min(rareAt, askedOrder.indexOf(w)); }
    }
    if (rare >= 2 || (rare === 1 && specific)) { specific = true; position = Math.min(position, rareAt); }
    const factFlat = flat(entry.fact);
    for (const concept of CONCEPTS) {
      const hit = concept.ask.exec(asked);
      if (!hit) continue;
      const fits = concept.sign && aboutSubject ? aboutSubject(entry.fact) && SAYS_SIGN.test(factFlat) : concept.fact.test(factFlat);
      if (!fits) continue;
      points += 2;
      specific = true;
      position = Math.min(position, asked.slice(0, hit.index).split(' ').filter(Boolean).length);
    }
    return { fact: entry.fact, points, specific, position };
  }).filter((s) => s.specific && s.points > 0).sort((a, b) => b.points - a.points);
  const top = scored[0];
  if (!top) return [];
  // A second fact only when the question clearly asked two things.
  return scored.slice(0, 2).filter((s) => s.points >= top.points * 0.5).sort((a, b) => a.position - b.position).map((s) => s.fact);
}

/**
 * asSentence for a fact, except that a parameter name at the start keeps its case: "n can be as
 * large as 20,000", not "N", because `n` is a name in the candidate's code (wave 6 review m5).
 */
function factSentence(question: string, fact: string, statement: string): string {
  const sentence = asSentence(narrowFact(question, fact));
  const lead = /^\s*([a-z_][a-z0-9_]*)\b/.exec(fact)?.[1];
  const names = new Set([...statement.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)`/g)].map((m) => m[1]));
  const keep = lead && names.has(lead) && sentence.toLowerCase().startsWith(`${lead} `);
  return keep ? lead + sentence.slice(lead.length) : sentence;
}

function hiddenOf(input: In): HiddenNotes {
  return { avoid: input.avoid ?? [], notes: [input.statement, ...input.examples, ...input.facts.map((entry) => entry.fact)].join(' ') };
}

/**
 * The answer that needs no model: the matching facts word for word, else the deflection when the
 * question touched a technique, else the simplest-reading line. Nothing here can confirm or name an approach.
 */
function fromNotes(input: In, kind: QuestionKind, uncovered?: string): Out {
  if (kind === 'approach') return { answer: DEFLECTION };
  const ret = returnAsk(input.question);
  // "What do I return if it is impossible": the case's own rule, even when a fact about the
  // returned value in general shares more words with the question.
  if (ret === 'impossible') {
    const rule = impossibleFact(input.facts.map((entry) => entry.fact)) ?? statementReturn(input.statement, ret);
    if (rule) return { answer: rule };
  }
  const facts = bestFacts(input.question, input.facts);
  if (facts.length > 0) return { answer: facts.map((fact) => factSentence(input.question, fact, input.statement)).join(' ') };
  const fromStatement = ret && statementReturn(input.statement, ret);
  if (fromStatement) return { answer: fromStatement };
  // A technique word in a question about the input ("is the index zero based") is not an idea.
  return { answer: uncovered ?? (kind === 'technique' && !asksAboutInput(input.question) ? DEFLECTION : UP_TO_YOU) };
}

/**
 * "Can I use the same coin more than once": answered from the notes or the statement before the
 * approach gate, which reads "can I use …" as a plan (wave 7, M3).
 */
function reuse(input: In): Out | null {
  const answer = reuseAnswer(input.question, input.statement, input.facts.map((entry) => entry.fact));
  return answer ? { answer } : null;
}

function rule(input: In): Out {
  if (asksForTime(input.question)) return { answer: timeAnswer(input.secLeft) };
  const reused = reuse(input);
  if (reused) return reused;
  return fromNotes(input, questionKind(input.question, hiddenOf(input)));
}

// The formula the owner heard on every answer; v0.3 removes it everywhere.
export const GOOD_QUESTION = /^\s*(?:that'?s a |a )?(?:good|great|nice) question[.!,]?\s*/i;
// "Assume you'd assume that…": the model echoed the question back as its assumption.
const ECHO = /\bassume (?:that )?(?:you'?d|you would|i'?d|i would|we'?d|we would) assume\b/;

/** Checks a model's answer; anything doubtful is replaced by the answer from the notes. */
function guarded(raw: string, input: In): Out {
  const hidden = hiddenOf(input);
  // The prefilter answers these; a model's words for a fact the notes state do not replace it.
  const reused = reuse(input);
  if (reused) return reused;
  const kind = questionKind(input.question, hidden);
  // The prefilter already keeps these away from a model. This is the second lock on that door.
  if (kind === 'approach') return { answer: DEFLECTION };
  const answer = asSentence(firstSentences(raw.replace(GOOD_QUESTION, ''), 2));
  if (!answer || ECHO.test(flat(answer))) return fromNotes(input, kind);
  if (deflects(answer)) {
    // The model declined to answer. A fact from the notes still beats a deflection; without one,
    // its caution stands, in our own fixed words.
    const itsChoice = /\bup to you\b|\bassume\b/.test(flat(answer)) && kind !== 'technique' ? UP_TO_YOU : DEFLECTION;
    return fromNotes(input, kind, itsChoice);
  }
  if (answerProblem(answer, hidden, input.question) !== null) return fromNotes(input, kind);
  // Where the question was about what the candidate may do, a yes or a no is a verdict on their idea.
  if (kind !== 'plain' && affirmLed(answer)) return fromNotes(input, kind);
  return { answer };
}

export const answerClarification: TaskSpec<'answerClarification'> = {
  name: 'answerClarification',
  system: SYSTEM,
  schema: obj({ answer: str() }),

  buildPrompt(input) {
    const examples = input.examples.slice(0, 3).map((e) => clipEnd(e, 200)).join('\n');
    const notes = input.facts.slice(0, 12).map((entry) => `- ${clipEnd(entry.fact, 240)}`).join('\n');
    const avoid = [...new Set((input.avoid ?? []).map((term) => term.trim()).filter(Boolean))].slice(0, MAX_AVOID_IN_PROMPT).join(', ');
    const recent = packTurns(input.recent, { maxTurns: 3, maxTokens: 180 });
    return sections(
      `Problem: ${clipEnd(input.statement, 1200)}`,
      examples && `Examples:\n${examples}`,
      `Notes:\n${notes || '- (no notes)'}`,
      avoid && `Off limits: ${clipEnd(avoid, 400)}`,
      input.secLeft !== null && `Time left: about ${Math.max(0, Math.round(input.secLeft / 60))} minutes`,
      recent && `Recent conversation:\n${recent}`,
      `Question: "${clipMiddle(input.question.trim().replace(/\s+/g, ' '), 800)}" ->`,
    );
  },

  parse: (raw, input) => guarded(text(extractObject(raw).answer, 'answer'), input),

  rule,

  prefilter(input) {
    // The clock is exact; a model would only paraphrase it.
    if (asksForTime(input.question)) return { answer: timeAnswer(input.secLeft) };
    const reused = reuse(input);
    if (reused) return reused;
    // No model gets the chance to confirm an idea.
    return questionKind(input.question, hiddenOf(input)) === 'approach' ? { answer: DEFLECTION } : null;
  },
};
