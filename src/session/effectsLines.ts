// The outbox lines an interviewer decision makes (pure; split out of effects.ts).

import type { Decision } from '@/contracts';
import type { OutLine } from './outbox';
import { endingOf, wordsOf } from './turnText';
import type { Step } from './types';

/**
 * Quiet after the candidate's last voice before a reply to an explanation starts (wave 6, decision
 * 4): a 3 s breath in the middle of an explanation is not its end.
 */
export const EXPLAIN_QUIET_MS = 3500;
/**
 * The same once the explanation has gone on after a pause (wave 7, decision 3): this speaker takes
 * long breaths, and a 4 s one was talked over at 3.5 s. Wave 8, decision 6: also after a pause of
 * LONG_PAUSE_MS seen inside the explanation; after a join the longest pause seen plus
 * PAUSE_MARGIN_MS, from this up to EXPLAIN_MAX_QUIET_MS.
 */
export const EXPLAIN_JOINED_QUIET_MS = 5000;
export const LONG_PAUSE_MS = 2500;
export const PAUSE_MARGIN_MS = 1000;
/** The reply still starts well within 8 s of the end of the explanation. */
export const EXPLAIN_MAX_QUIET_MS = 6500;
/** Fewer words than this is a short answer ("bottom up", "yes, O of n"): it keeps the quick reply. */
const SHORT_ANSWER_WORDS = 6;

/**
 * The step is the reply to a spoken turn that explains something. Typed turns, Ask, questions and
 * short answers are answered at once.
 */
export function explains({ event }: Step): boolean {
  if (event.kind !== 'turn') return false;
  const turn = event.turn;
  if (turn.typed || turn.closedBy === 'ask') return false;
  if (endingOf(turn.text) === 'addressed') return false;
  return wordsOf(turn.text).length >= SHORT_ANSWER_WORDS;
}

/** How long the line waits for quiet, and whether it yields to the candidate going on. */
function timing(step: Step): Pick<OutLine, 'quietMs' | 'yields'> {
  if (step.decision.unprompted === true || !explains(step)) return {};
  return { quietMs: explainQuietMs(step.origin), yields: true };
}

/** How long a reply to an explanation waits for quiet (wave 8, decision 6). */
export function explainQuietMs(origin: Step['origin']): number {
  const pauseMs = origin.pauseMs ?? 0;
  if (origin.joined === true) return Math.min(EXPLAIN_MAX_QUIET_MS, Math.max(EXPLAIN_JOINED_QUIET_MS, pauseMs + PAUSE_MARGIN_MS));
  return pauseMs >= LONG_PAUSE_MS ? EXPLAIN_JOINED_QUIET_MS : EXPLAIN_QUIET_MS;
}

/** A fixed line with nothing special about it (the opening is never dropped). */
export function plainLine(move: Decision['move'], text: string): OutLine {
  return {
    move, text, words: 'bank', source: 'bank', latencyMs: null, hintLevel: null, unprompted: false,
    protect: move === 'opening',
  };
}

/** The decision's own line: the interviewer model's words (from the cloud) or a fixed line. */
export function decisionLine(step: Step, text: string): OutLine {
  const { decision, event } = step;
  const model = decision.words === 'brain' && (event.kind === 'turn' || event.kind === 'acted') && event.act !== null ? event : null;
  return {
    ...plainLine(decision.move, text),
    words: model ? 'brain' : 'bank',
    source: model ? 'cloud' : 'bank',
    latencyMs: model ? model.latencyMs : null,
    hintLevel: decision.move === 'hint' ? decision.hintLevel : null,
    unprompted: decision.unprompted === true,
    ...timing(step),
  };
}
