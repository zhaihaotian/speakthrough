// Wave 9 (lead decision 1, ai part): a complete complexity answer said in words is read as one. In
// the owner's spoken retest the time was said as a spoken product with no "O" ("amount multiply the
// number of coins"), the rule classifier gave `time: null`, and layer 1 parked the answer ("We'll come
// back to complexity.") although both values had been given. A spoken product or sum is now a time
// (or space) value, in the same form as the typed "O(n * m)" ("O(m*n)") or, with words, in the
// candidate's own terms ("O(amount * coins)"). Counts and "time" phrases are not complexities, and the
// forms that worked before keep their values exactly.
import { describe, expect, it } from 'vitest';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { EDGE_CASES } from '../fixtures';
import { classifyUtterance as task } from './classifyUtterance';

type In = TaskIO['classifyUtterance']['in'];
type Row = [text: string, pending: PendingAsk | null, category: UtteranceCategory, time: string | null, space: string | null];

/** What layer 1 makes of the turn: the prefilter, else the rule fallback (no model). */
function classify(utterance: string, pending: PendingAsk | null, coding = false): TaskIO['classifyUtterance']['out'] {
  const input: In = { utterance, recent: [], pending, coding, edgeCases: EDGE_CASES };
  return task.prefilter!(input) ?? task.rule!(input);
}

const PRODUCT = 'O(amount * coins)';
const NM = 'O(m*n)';

// Spoken products and sums, with or without "O".
const SPOKEN: Row[] = [
  ['the time would be amount multiply the number of coins', 'complexity', 'answer', PRODUCT, null],
  ['the time would be amount multiply the number of coins', null, 'complexity', PRODUCT, null],
  ['amount times the number of coins', 'complexity', 'answer', PRODUCT, null],
  ['amount times the number of coins', 'timeComplexity', 'answer', PRODUCT, null],
  ['amount multiplied by the number of coins', 'complexity', 'answer', PRODUCT, null],
  ['amount multiply by the number of coins', 'complexity', 'answer', PRODUCT, null],
  ['n times m', 'complexity', 'answer', NM, null],
  ['n times m', null, 'complexity', NM, null],
  ['n multiplied by m', 'complexity', 'answer', NM, null],
  ['n multiply m', 'timeComplexity', 'answer', NM, null],
  ['O of n times m', 'complexity', 'answer', NM, null],
  ['O of n multiplied by m', 'complexity', 'answer', NM, null],
  ['big O of n m', 'complexity', 'answer', NM, null],
  ['O of amount multiply the number of coins', 'complexity', 'answer', PRODUCT, null],
  ['the number of coins times the amount', 'complexity', 'answer', 'O(coins * amount)', null],
  ['the time is the number of coins times the amount', null, 'complexity', 'O(coins * amount)', null],
  ['the space is amount times coins', null, 'complexity', null, PRODUCT],
  ['amount times coins', 'spaceComplexity', 'answer', null, PRODUCT],
  ['the time is amount plus coins', null, 'complexity', 'O(amount + coins)', null],
  ['n plus m', 'complexity', 'answer', 'O(m+n)', null],
  // Both values in one sentence: the time in words, the space as O(n).
  ['the time is n times m and the space is O(n)', 'complexity', 'answer', NM, 'O(n)'],
  ['time is amount times the number of coins and space is O(n)', 'complexity', 'answer', PRODUCT, 'O(n)'],
  ['so the time would be amount multiply the number of coins, and the space would be O of n where n is the amount', 'complexity', 'answer', PRODUCT, 'O(n)'],
  ['amount multiply the number of coins for time and O(amount) for space', 'complexity', 'answer', PRODUCT, 'O(amount)'],
];

// The record's shape: the candidate is in the editor when the complexity is asked.
const WHILE_CODING: Row[] = [
  ['the time would be amount multiply the number of coins and the space complexity would be O(n)', 'complexity', 'answer', PRODUCT, 'O(n)'],
];

// Forms that worked before wave 9: the same values as before.
const REGRESSION: Row[] = [
  ['O(n * m)', 'complexity', 'answer', NM, null],
  ['O(n*m)', null, 'complexity', NM, null],
  ['big o of n times m for the time', null, 'complexity', NM, null],
  ['the time would be O of n times m', 'complexity', 'answer', NM, null],
  ['time is O of n and space is O of one', 'complexity', 'answer', 'O(n)', 'O(1)'],
  ['O of amount plus coins', 'complexity', 'answer', 'O(amount + coins)', null],
  ['the time complexity is amount times coins', null, 'complexity', PRODUCT, null],
  ['O(amount * coins) time', null, 'complexity', PRODUCT, null],
  ['the time is linear in the amount', 'complexity', 'answer', 'O(n)', null],
  ['it is linear in the amount', 'complexity', 'answer', 'O(n)', null],
  ['O of n squared', 'complexity', 'answer', 'O(n^2)', null],
  ['O(n log n) time and O(1) space', 'complexity', 'answer', 'O(n log n)', 'O(1)'],
];

// Not complexities, whatever the interviewer is waiting for.
const NEGATIVE: Row[] = [
  ['two times', 'complexity', 'answer', null, null],
  ['two times', null, 'thinking', null, null],
  ['this time', 'complexity', 'answer', null, null],
  ['at the same time', 'complexity', 'answer', null, null],
  ['every time we loop', 'complexity', 'answer', null, null],
  ['every time we loop', null, 'thinking', null, null],
  ['one more time', 'complexity', 'repeat', null, null],
  ['n times', 'complexity', 'answer', null, null],
  ['I loop n times', null, 'thinking', null, null],
  ['run it two times', null, 'thinking', null, null],
  ['the loop runs amount times', 'complexity', 'answer', null, null],
  ['three times the amount', 'complexity', 'answer', null, null],
  ['it is three times faster', 'complexity', 'answer', null, null],
  ['I multiply the amount by two', null, 'thinking', null, null],
  ['multiply by the coin', null, 'thinking', null, null],
  ['the answer is amount times coins', null, 'thinking', null, null],
  ['dp of i plus one', null, 'thinking', null, null],
  ['every time we add the coin plus the rest', null, 'thinking', null, null],
  ['at the same time we keep the amount times the coin', null, 'thinking', null, null],
  ['this time I will try the coin plus the remainder', null, 'approach', null, null],
  ['we do it twice times the coins', 'complexity', 'answer', null, null],
  ['let me try it one more time', null, 'thinking', null, null],
];

describe('wave 9, decision 1: a spoken product is a time complexity', () => {
  const rows: [string, Row][] = [
    ...SPOKEN.map((r): [string, Row] => ['spoken', r]),
    ...REGRESSION.map((r): [string, Row] => ['regression', r]),
    ...NEGATIVE.map((r): [string, Row] => ['negative', r]),
  ];

  it('has at least 40 rows, half of them negatives and regressions', () => {
    expect(rows.length + WHILE_CODING.length).toBeGreaterThanOrEqual(40);
    expect(NEGATIVE.length + REGRESSION.length).toBeGreaterThanOrEqual((rows.length + WHILE_CODING.length) / 2);
  });

  it.each(rows)('%s: "%s"', (_kind, [text, pending, category, time, space]) => {
    const out = classify(text, pending);
    expect({ category: out.category, time: out.time, space: out.space }).toEqual({ category, time, space });
  });

  it.each(WHILE_CODING)('while coding: "%s"', (text, pending, category, time, space) => {
    const out = classify(text, pending, true);
    expect({ category: out.category, time: out.time, space: out.space }).toEqual({ category, time, space });
  });

  it('a value read from words is marked as a complexity', () => {
    expect(classify('amount times the number of coins', 'complexity').also).toContain('complexity');
    expect(classify('two times', 'complexity').also).not.toContain('complexity');
  });
});
