// Wave 12 replay fix (a real interview on Container With Most Water): the brief allowed hint level 3
// and the model said the key step instead, shown to the candidate as "Hint 3 of 5". A HARD guard:
// the words may not carry what only a LATER rung of the ladder says. It is lexical and deterministic:
// the later rungs' words, less what the allowed rungs, the problem's own text and the candidate's
// own words already hold. One leaked word is not enough ("from start to end" is an idiom, and a lone
// technique name is the AI layer's guard); several leaked words, or leaked words in the order a
// later rung puts them, are.

import type { BrainVerdict, TurnBrief } from '@/contracts';
import { words } from './cues';
import { ladderTexts } from './hints';
import { findApproach } from './state';
import type { State } from './state';

/** Leaked words plus leaked word pairs from which the words give a later rung away. */
export const LATER_HINT_SCORE = 3;
/** The words that stand in when no hint is allowed and the final attempt's words gave one (GOAL.tried). */
export const TRIED_LINE = 'What have you tried so far?';
const KEEP_STEMS = 1500;

// Function words and the interview's everyday words: they say nothing about a step of the solution.
const STOP: ReadonlySet<string> = new Set(`
a an the and or but nor so yet if then than else of in on at by for with without from to into onto over under up
down out off about as is am are was were be been being do does did doing done have has had having i me my mine
myself you your yours yourself we us our ours he him his she her it its itself they them their theirs this that
these those there here what which who whom whose when where why how can could would should will shall may might
must not no yes any all some more most less least few many much own other another such only just also very too
again once ever never always either neither same both each every one two three thought think thinking consider
considered try trying tried let lets say see know need want get got go going use using look make take give tell
mean okay ok sure right good great well now thing things something anything everything nothing way idea happen
happens like kind maybe perhaps still really actually already far problem solution approach code question
example input output dont cant isnt wont doesnt didnt youre were weve ive id ill
`.split(/\s+/).filter((w) => w !== ''));

/** "pointers" and "pointer", "ends" and "end", "moving" and "move": one stem. Short words stay. */
export function stemOf(word: string): string {
  let w = word.toLowerCase().replace(/'s$/, '').replace(/'/g, '');
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (/[^siu]s$/.test(w)) w = w.slice(0, -1);
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  if (/([bdgmnprt])\1$/.test(w)) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith('e') && !w.endsWith('ee')) w = w.slice(0, -1);
  return w;
}

function contentWord(w: string): boolean {
  const plain = w.replace(/'/g, '');
  return plain.length > 1 && !/^\d+$/.test(plain) && !STOP.has(plain) && !STOP.has(plain.replace(/s$/, ''));
}

/** The content stems of each sentence, in order (the pairs are read within a sentence). */
function sentenceStems(text: string): string[][] {
  return text.split(/[.!?;:]+(?:\s|$)/).map((part) => words(part.replace(/_/g, ' ')).filter(contentWord).map(stemOf))
    .filter((list) => list.length > 0);
}

export function stemsOf(text: string): Set<string> {
  return new Set(sentenceStems(text).flat());
}

function pairsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const list of sentenceStems(text)) for (let i = 0; i + 1 < list.length; i += 1) out.add(`${list[i]} ${list[i + 1]}`);
  return out;
}

/**
 * Remembers the candidate's words for this turn, and the notes' words for the approach they stated
 * before it (their approach words count as theirs). The approach a verdict gives the turn itself is
 * not taken: a model that labels the turn with the answer's approach would excuse its own hint.
 */
export function noteHeard(s: State, text: string): void {
  const approach = findApproach(s, s.approach?.id);
  const parts = [text, ...(approach ? [approach.name, approach.summary, ...approach.keywords] : [])];
  const old = s.v3.heardStems ?? [];
  const known = new Set(old);
  const fresh = [...stemsOf(parts.join('. '))].filter((w) => !known.has(w));
  if (fresh.length > 0) s.v3.heardStems = [...old, ...fresh].slice(-KEEP_STEMS);
}

/** The problem as the candidate was given it: its own words are no hint. */
function problemText(s: State): string {
  const p = s.problem;
  const examples = Array.isArray(p.examples) ? p.examples.flatMap((e) => [e.input, e.output, e.explain ?? '']) : [];
  const facts = Array.isArray(p.hidden.constraints) ? p.hidden.constraints.map((c) => c.fact) : [];
  return [p.title, p.statement, p.spoken, p.entry, p.functionName, ...examples, ...facts]
    .filter((x): x is string => typeof x === 'string').join('. ');
}

function applies(s: State, brief: TurnBrief, v: BrainVerdict): boolean {
  if (s.phase === 'discussing' || s.phase === 'coding') return true;
  return s.phase === 'afterDone' && (brief.hint !== null || v.intent === 'hint');
}

export interface LaterHintReading {
  /** Stems only a later rung has, neither the allowed rungs, the problem nor the candidate. */
  stems: string[];
  /** Word pairs in a later rung's order with at least one such stem. */
  pairs: string[];
  score: number;
}

/** What of a later rung the words carry (exported for the tests). */
export function readLaterHint(s: State, brief: TurnBrief, v: BrainVerdict, said: string): LaterHintReading {
  const none = { stems: [], pairs: [], score: 0 };
  if (!applies(s, brief, v)) return none;
  const allowed = Math.max(s.hintLevel, brief.hint?.level ?? 0);
  const rungs = ladderTexts(s);
  const later = rungs.filter((r) => r.level > allowed);
  if (later.length === 0) return none;
  const own = stemsOf([problemText(s), brief.hint?.rung ?? '', ...rungs.filter((r) => r.level <= allowed).map((r) => r.text)].join('. '));
  for (const w of s.v3.heardStems ?? []) own.add(w);
  const laterText = later.map((r) => r.text).join('. ');
  const laterStems = stemsOf(laterText);
  const leaked = new Set([...stemsOf(said)].filter((w) => laterStems.has(w) && !own.has(w)));
  if (leaked.size === 0) return none;
  const laterPairs = pairsOf(laterText);
  const pairs = [...pairsOf(said)].filter((p) => laterPairs.has(p) && p.split(' ').some((w) => leaked.has(w)));
  return { stems: [...leaked], pairs, score: leaked.size + pairs.length };
}

/** The words give away a rung after the allowed one (or after the last one given, when none is allowed). */
export function givesLaterHint(s: State, brief: TurnBrief, v: BrainVerdict, said: string): boolean {
  return readLaterHint(s, brief, v, said).score >= LATER_HINT_SCORE;
}

/**
 * The final attempt (a hard refusal would leave a turn that owes a reply in silence): the allowed
 * rung in the notes' own words, or, with no hint allowed, what they have tried so far.
 */
export function withoutLaterHint(s: State, brief: TurnBrief, v: BrainVerdict): BrainVerdict {
  if (v.say === null || !givesLaterHint(s, brief, v, v.say)) return v;
  if (brief.hint !== null) return { ...v, say: brief.hint.rung, intent: 'hint' };
  return { ...v, say: TRIED_LINE, intent: 'probe' };
}
