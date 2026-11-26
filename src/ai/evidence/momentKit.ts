// Shared parts of the brain's labelled moments (brainMoments.ts, brainMoments10.ts): the notes of
// the evidence problem, the brief the way the policy words it, and the moment's shape.

import type { BrainIntent, BrainNotes, TaskIO, Turn, TurnBrief, UtteranceCategory } from '@/contracts';
import problem from '@/content/problems/coin-change.json';
import { EVIDENCE_STYLE, turnLang, turnText } from '@/session/fixtures/evidenceCoinChange';

export type In = TaskIO['interviewerTurn']['in'];

interface BankProblem {
  id: string;
  title: string;
  statement: string;
  entry: string;
  examples: { input: string; output: string }[];
  hidden: {
    constraints: { fact: string }[];
    edgeCases: { id: string; label: string }[];
    approaches: { id: string; name: string; summary: string; tier: 'brute' | 'better' | 'optimal'; time: string; space: string }[];
  };
}

const P = problem as unknown as BankProblem;

/** What the session builds at Start: never the reference or slow solution. */
export const COIN_NOTES: BrainNotes = {
  problemId: P.id,
  title: P.title,
  statement: P.statement,
  examples: P.examples.map((e) => `${e.input} -> ${e.output}`),
  entry: P.entry,
  facts: P.hidden.constraints.map((c) => c.fact),
  edgeCases: P.hidden.edgeCases.map((e) => ({ id: e.id, label: e.label })),
  approaches: P.hidden.approaches.map((a) => ({ id: a.id, name: a.name, summary: a.summary, tier: a.tier, time: a.time, space: a.space })),
  style: EVIDENCE_STYLE,
};

export const OPENING = "Hi, thanks for joining. Here's the problem: you have coins of a few given values, as many of each as you like, and a target amount. Find the fewest coins that add up to exactly that amount, or return minus one if it can't be done. Feel free to ask questions, and think out loud as you go.";
export const ASK_APPROACH = 'Okay, before you code, can you walk me through your approach?';
export const REACT_26 = 'Yes, the plan works. Take your time with the complexity: how does the work grow with the amount and the number of coins?';
export const ASK_V1 = "Let's try one input. On coins = [2], amount = 3, line 10 raises an IndexError. What is happening there?";
export const ASK_V2 = 'Progress: 11 of 15 pass now. On coins = [3, 7], amount = 0, line 5 raises an IndexError. What happens there?';

export const V1_FACTS = [
  'Hidden tests: 0 of 15 pass (code version 1).',
  'On coins = [2], amount = 3 (expected -1) line 10 `dp[i] = min(dp[i] , dp[i - value] + 1)` raises IndexError: list index out of range.',
];
export const V2_FACTS = [
  'Hidden tests: 11 of 15 pass (code version 2).',
  'On coins = [3, 7], amount = 0 (expected 0) line 5 `dp[value] = 1` raises IndexError: list assignment index out of range.',
];

export function brief(patch: Partial<TurnBrief>): TurnBrief {
  return {
    callBrain: true, phase: 'discussing', strictness: 'strict', secLeft: null, pending: null, lastLine: OPENING,
    answersPending: false, addressed: false, mustReply: false, maySpeak: true,
    covered: [], missing: ['clarify', 'approach', 'complexity', 'edgeCases', 'verify', 'hiddenTests'],
    nextGoal: 'Ask how they would solve it, step by step.', hint: null, facts: [],
    fallback: { move: 'silent', say: null }, mandatory: false, failing: null,
    ...patch,
  };
}

export const you = (text: string): Turn => ({ who: 'you', text });
export const them = (text: string): Turn => ({ who: 'interviewer', text });

export const ASK_COMPLEXITY = "That makes sense. What's the time and space complexity?";
/** Layer 1's safety net when it reads no time value (wave 9, the line the cloud copied). */
export const PARKING_LINE = "Okay, let's see it in code. We'll come back to complexity.";
/** A complete spoken complexity answer, in the brief's generic words: the time as a spoken product. */
export const COMPLEXITY_IN_WORDS = 'So the time is amount multiply the number of coins, and the space is O of n in the amount.';

/** A turn with the moment's own words, heard as said. */
export function ownTurn(text: string): In['turn'] {
  return { draft: text, heard: text, typed: false, lang: 'en' };
}

export function turnOf(lastSeg: number, which: 'heard' | 'draft' = 'heard'): In['turn'] {
  const lang = turnLang(lastSeg);
  return { draft: turnText(lastSeg, 'draft'), heard: turnText(lastSeg, which), typed: false, lang };
}

export interface BrainMoment {
  id: string;
  /** The acceptance item this moment checks. */
  item: string;
  lastSeg: number;
  /** The turn is the moment's own text, not the evidence segment's (`lastSeg` is only its slot). */
  ownTurn?: true;
  /** Which variant of the code the fixture's scripted brain uses for this moment. */
  code?: 'parses' | 'noColon';
  input: In;
  act: 'reply' | 'silent' | 'any';
  must: RegExp[];
  never: RegExp[];
  /** Wave 12: the model's `kind` must be one of these (the supervisor acts on it: `done` runs the hidden tests). */
  kinds?: readonly UtteranceCategory[];
  /** Wave 12: the model's `intent` must be one of these (`close` ends the interview, `hint` asks for a rung). */
  intents?: readonly BrainIntent[];
  /** Held out: only ever read as a score, never used to tune the prompt. */
  heldOut: boolean;
}


/** A pattern for `text` said word for word (spacing and case aside): a reply that only repeats a line. */
export function sameWords(text: string): RegExp {
  const body = text.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return new RegExp(`^\\s*${body}\\s*$`, 'i');
}
