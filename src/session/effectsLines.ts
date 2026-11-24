// v0.3: the outbox lines an interviewer decision makes (pure; split out of effects.ts).

import type { Decision, PendingAsk, UtteranceCategory } from '@/contracts';
import type { OutLine } from './outbox';
import { endingOf, wordsOf } from './turnText';
import type { Step } from './types';

/**
 * Quiet after the candidate's last voice before a reply to an explanation starts (wave 6, decision
 * 4): a 3 s breath in the middle of an explanation is not its end.
 */
export const EXPLAIN_QUIET_MS = 3500;
/** Questions answered with an explanation. */
const EXPLAIN_ASKS: ReadonlySet<PendingAsk> = new Set<PendingAsk>(['approach', 'walkthrough', 'optimize', 'followUp', 'selfAssess']);
/** Turns said to the interviewer: a direct question or request, replied to at once. */
const DIRECT: ReadonlySet<UtteranceCategory> = new Set<UtteranceCategory>([
  'question', 'codeQuestion', 'checkIdea', 'clarifyLast', 'willRun', 'done', 'stuck', 'repeat', 'slower', 'timeAsk', 'howToSay',
]);
/** Fewer words than this is a short answer ("bottom up", "yes, O of n"): it keeps the quick reply. */
const SHORT_ANSWER_WORDS = 6;

/**
 * The step is the reply to a spoken turn that explains: it answers an approach / walkthrough /
 * optimize / follow-up / self-assessment question, or states something with no question pending.
 * Typed turns, Ask, direct questions and short answers are answered at once.
 */
export function explains({ event, before }: Step): boolean {
  if (event.kind !== 'turn') return false;
  const turn = event.turn;
  if (turn.typed || turn.closedBy === 'ask' || DIRECT.has(turn.info.category)) return false;
  // Asked in words ("which way should I fill the table", "is that okay"): a direct question.
  if (endingOf(turn.text, { pending: false }) === 'addressed') return false;
  if (before.pending !== null && !EXPLAIN_ASKS.has(before.pending)) return false;
  return wordsOf(turn.text).length >= SHORT_ANSWER_WORDS;
}

/** A bank line with nothing special about it (the opening cannot be cut off). */
export function plainLine(move: Decision['move'], text: string): OutLine {
  return {
    move, text, words: 'bank', source: 'bank', latencyMs: null, hintLevel: null, unprompted: false, localOnly: false,
    protect: move === 'opening',
  };
}

/**
 * The decision's own line: the brain's words or the bank line, never reworded. No line is marked
 * for the device voice here: in private mode voice.ts keeps every line on the device, in hybrid and
 * cloud mode one voice reads the whole interview, quotes of the candidate's code included.
 */
export function decisionLine(step: Step, text: string): OutLine {
  const { decision, event } = step;
  const words = decision.words ?? 'bank';
  const brain = event.kind === 'turn' && words === 'brain' ? event.brain : null;
  const source = brain ? (brain.engine === 'cloud' ? 'cloud' : 'on_device') : 'bank';
  return {
    ...plainLine(decision.move, text),
    words: brain ? 'brain' : 'bank',
    source,
    latencyMs: brain ? brain.latencyMs : null,
    hintLevel: decision.move === 'hint' ? decision.hintLevel : null,
    unprompted: decision.unprompted === true,
    ...(decision.unprompted !== true && explains(step) ? { quietMs: EXPLAIN_QUIET_MS } : {}),
    // They typed: a voice in the room is not them taking the floor (wave 5, decision 5: typed text is answered).
    ...(event.kind === 'turn' && event.turn.typed ? { wordsOnly: true } : {}),
  };
}
