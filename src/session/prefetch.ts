// Which interviewer lines are worth fetching from the cloud voice ahead of time, so that they
// start without a pause. Every prefetched line is a real request to the voice model, so the lists
// are short and staged: only lines that almost every interview hears, asked for when they are near.

import type { Problem } from '@/contracts';
import { ackFollowUpLine, closingLine, goAheadLine, openingLine, selfAssessLine, wrapUpLine } from './lines';

/** At the Start click: the opening (always spoken, word for word) and the usual go-ahead. */
export function startLines(problem: Pick<Problem, 'spoken'>, totalSec: number | null): string[] {
  return [openingLine(problem.spoken ?? '', totalSec), goAheadLine()];
}

/**
 * Once the end is in sight (every hidden test passed, or the wrap-up has begun): the ending, and
 * before it the acknowledgement that closes every follow-up. `wrapping`: the self-assessment
 * question has already been asked.
 */
export function endingLines(wrapping: boolean): string[] {
  const rest = [wrapUpLine(), closingLine()];
  return wrapping ? rest : [ackFollowUpLine(), selfAssessLine('finished'), ...rest];
}
