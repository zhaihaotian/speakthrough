// Lead integration fix (wave 3): an answer that steps through example values keeps its tracing
// tick, as an approach with the same words does. Track R of the evidence replay reads the DP
// explanation as the answer to the complexity question; without the tick the judge of V1 asked
// for a walkthrough instead of naming the crash (acceptance items 9-11).

import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { turnText } from '@/session/fixtures/evidenceCoinChange';
import { EDGE_CASES } from '../fixtures';
import { classifyUtterance as task } from './classifyUtterance';

type In = TaskIO['classifyUtterance']['in'];

const input = (utterance: string, patch: Partial<In> = {}): In => ({ utterance, recent: [], pending: null, coding: false, edgeCases: EDGE_CASES, ...patch });

describe('rule: tracing under a pending question', () => {
  it('the drafted DP explanation (turn 23-25) under the complexity question is an answer that also traces', () => {
    const out = task.rule!(input(turnText(25, 'draft'), { pending: 'complexity' }));
    expect(out.category).toBe('answer');
    expect(out.also).toContain('tracing');
  });

  it('values stepped through ("dp5 is one, dp10 is one") count as tracing in an answer, like in an approach', () => {
    const said = 'so dp1 is one and dp5 is one and dp10 is one';
    expect(task.rule!(input(said, { pending: 'complexity' })).also).toContain('tracing');
    expect(task.rule!(input('so it is a table', { pending: 'complexity' })).also).not.toContain('tracing');
  });
});
