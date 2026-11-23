import { describe, expect, it } from 'vitest';
import type { Problem } from '@/contracts';
import { DEFLECTION, avoidTerms, clarificationFacts, leaksApproach } from './clarify';
import { answered } from './testkit/fakes';
import { setup } from './testkit/harness';
import { TEST_PROBLEM } from './testkit/problem';

/** A search problem whose statement itself says "sorted", and whose notes use it as a keyword too. */
const SORTED: Problem = {
  ...TEST_PROBLEM,
  id: 'find-in-sorted',
  title: 'Find a Number',
  statement: 'Given a sorted list of integers `nums` and a `target`, return the index of `target`, or -1.',
  spoken: 'given a sorted list of numbers and a target, find where the target is.',
  hidden: {
    ...TEST_PROBLEM.hidden,
    constraints: [
      { id: 'dupes', fact: 'There are no duplicates.', keywords: ['duplicate', 'repeat', 'skip'] },
    ],
    approaches: [
      { id: 'scan', name: 'linear scan', summary: 'Look at every number.', time: 'O(n)', space: 'O(1)', tier: 'brute', keywords: ['every number', 'sorted', 'skip'] },
      { id: 'bisect', name: 'Binary Search', summary: 'Halve the range.', time: 'O(log n)', space: 'O(1)', tier: 'optimal', keywords: ['binary search', 'halve', 'mid', 'dp', ' '] },
    ],
  },
};

describe('clarification input: facts and the avoid list', () => {
  it('passes each constraint fact with the keywords that find it', () => {
    expect(clarificationFacts(TEST_PROBLEM)).toEqual([
      { fact: 'The string can be empty. Return 0 for an empty string.', keywords: ['empty'] },
      { fact: 'It is case-sensitive.', keywords: ['case'] },
    ]);
    // A copy: nothing downstream can change the problem's own notes.
    expect(clarificationFacts(TEST_PROBLEM)[0]?.keywords).not.toBe(TEST_PROBLEM.hidden.constraints[0]?.keywords);
  });

  it('lists approach names and technique keywords, once each, in lower case', () => {
    expect(avoidTerms(TEST_PROBLEM)).toEqual(['brute force', 'every start', 'sliding window']);
  });

  it('leaves out words the problem itself uses, or that a clarifying question needs', () => {
    // "sorted" is in the statement; "skip" is how a candidate asks about duplicates.
    expect(avoidTerms(SORTED)).toEqual(['linear scan', 'every number', 'binary search', 'halve', 'mid', 'dp']);
  });

  it('recognises an answer that names the approach, whole words only', () => {
    const avoid = avoidTerms(TEST_PROBLEM);
    expect(leaksApproach('Yes, a sliding window approach would be suitable for this problem.', avoid)).toBe(true);
    expect(leaksApproach('Sliding-windows are one option.', avoid)).toBe(true);
    expect(leaksApproach("I wouldn't start with BRUTE FORCE.", avoid)).toBe(true);
    expect(leaksApproach('Yes, the string can be empty. Return 0.', avoid)).toBe(false);
    expect(leaksApproach('Every starting point is fine.', avoid)).toBe(false);
    expect(leaksApproach('', avoid)).toBe(false);
    expect(leaksApproach('The middle element.', ['mid'])).toBe(false);
  });
});

describe('answering a clarifying question never names the approach', () => {
  it('replaces an answer that confirms a technique with a question back, shown as a prewritten line', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'], tag: 'question' });
    h.ai.on('answerClarification', () => answered(
      { answer: 'Yes, a sliding window approach would be suitable for this problem.' }, { latencyMs: 900 },
    ));

    await h.hear('should i use a sliding window for this');

    expect(h.view().lines.at(-1)).toMatchObject({ who: 'interviewer', text: DEFLECTION, source: 'bank', latencyMs: null });
    expect(h.speaker.texts()).toEqual([DEFLECTION]);
    expect(JSON.stringify(h.view().lines.filter((l) => l.who === 'interviewer'))).not.toMatch(/sliding window/i);
  });

  it('lets an ordinary answer through unchanged', async () => {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'] });
    h.ai.on('answerClarification', () => ({ answer: 'It is case-sensitive.' }));
    await h.hear('Is it case-sensitive?');
    expect(h.interviewerLines()).toEqual(['It is case-sensitive.']);
    expect(h.view().lines.at(-1)?.source).toBe('on_device');
  });
});
