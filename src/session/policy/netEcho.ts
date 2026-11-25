// Wave 9, decision 1 (policy part): a verdict whose words are the brief's own safety-net line has no
// words of its own. Only its complexity reading may still count, when the turn answers a pending
// complexity question: layer 1 then decides the turn again with those values.

import type { BrainVerdict, CandidateTurn } from '@/contracts';
import { isComplexityAsk } from './state';
import type { TurnReading } from './turnReading';

/** Trimmed, lower case, without its final punctuation. */
function bare(line: string): string {
  return line.trim().toLowerCase().replace(/[\s.!?…]+$/, '');
}

/** The verdict's words are the safety-net line itself (the same text after trimming, case and final punctuation). */
export function echoesNet(words: string | null, net: string | null): boolean {
  return words !== null && net !== null && bare(words) !== '' && bare(words) === bare(net);
}

/**
 * The turn with the verdict's time and space filled in where layer 1 read none, when the turn answers
 * a pending complexity question. The values pass the same check as any other reading (`cleanInfo`,
 * in `readTurn`). Nothing else of the verdict is used.
 */
export function withNetValues(turn: CandidateTurn, v: BrainVerdict, read: TurnReading | null): CandidateTurn {
  const asked = read !== null && read.answersPending && (isComplexityAsk(read.answerable) || read.answerable === 'confirmComplexity');
  if (!asked || (v.time === null && v.space === null)) return turn;
  const info = turn.info;
  return { ...turn, info: { ...info, time: info.time ?? v.time ?? null, space: info.space ?? v.space ?? null } };
}
