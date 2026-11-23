import { describe, expect, it } from 'vitest';
import type { Problem } from '@/contracts';
import { DEFLECTION, avoidTerms, clarificationFacts, guardTerms, leaksApproach } from './clarify';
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

describe('second lock: an idea is never confirmed or denied, whatever the model says', () => {
  async function answerTo(question: string, modelAnswer: string): Promise<string | undefined> {
    const h = setup();
    await h.start();
    h.policy.on('utterance', { move: 'answer', effects: ['answerQuestion'], tag: 'question' });
    h.ai.on('answerClarification', () => ({ answer: modelAnswer }));
    await h.hear(question);
    return h.interviewerLines().at(-1);
  }

  it('a yes or no to "should I use …" becomes a question back, even when the answer names nothing', async () => {
    // The real run: Nano answered this with a "yes". Without the technique word it still confirms.
    expect(await answerTo('should i use a sliding window for this', 'Yes, that would work well here.')).toBe(DEFLECTION);
    expect(await answerTo('Should I go with a set here?', 'No, I would not.')).toBe(DEFLECTION);
  });

  it('asking for approval of the idea gets a question back, not a verdict', async () => {
    expect(await answerTo('Am I on the right track?', "Yes, you're on the right track.")).toBe(DEFLECTION);
    expect(await answerTo('Would a set of seen characters work here', 'Yes, a set is a good choice.')).toBe(DEFLECTION);
    expect(await answerTo('Is that the optimal approach?', 'Not quite. You can do better.')).toBe(DEFLECTION);
    expect(await answerTo('Is there a better way to do this?', 'Yes, there is a linear solution.')).toBe(DEFLECTION);
  });

  it('a question that names a technique gets no verdict on it either', async () => {
    expect(await answerTo('What about a heap for the characters?', 'Sure, that is fine.')).toBe(DEFLECTION);
  });

  it('a verdict in the middle of the answer counts as much as one at the start', async () => {
    expect(await answerTo('Would a set work?', 'A set would work fine here.')).toBe(DEFLECTION);
    expect(await answerTo('Should I use a dictionary?', 'Using one is a good choice for fast lookups.')).toBe(DEFLECTION);
    expect(await answerTo('am i on the right track', 'I think you are on the right track.')).toBe(DEFLECTION);
    expect(await answerTo('Should I try two pointers here?', 'You could, it is suitable for this problem.')).toBe(DEFLECTION);
    // A fact that the question also asked for, with no verdict on the idea, is still answered.
    expect(await answerTo('Can I use a dictionary, or is memory limited?', 'Memory is not limited.')).toBe('Memory is not limited.');
  });

  it('an answer that names any well-known technique is not used, even one the notes do not list', async () => {
    expect(await answerTo('Is the string ASCII only?', 'Yes, ASCII only. A trie would be overkill.')).toBe(DEFLECTION);
    expect(await answerTo('Can the string be empty?', 'Yes. Then a hash table stays empty and you return 0.')).toBe(DEFLECTION);
  });

  it('ordinary clarifying questions keep their answers, yes and no included', async () => {
    expect(await answerTo('Can I use extra memory?', 'Yes, extra memory is fine.')).toBe('Yes, extra memory is fine.');
    expect(await answerTo('Is it case-sensitive?', 'Yes, it is case-sensitive.')).toBe('Yes, it is case-sensitive.');
    expect(await answerTo('should i return the substring or only the length', 'Only the length.')).toBe('Only the length.');
    expect(await answerTo('Can the string be empty?', 'Yes. Return 0 for an empty string.')).toBe('Yes. Return 0 for an empty string.');
    // Questions about the rules of the interview are not questions about the idea.
    expect(await answerTo('Is it okay if I return 0 for an empty string?', 'Yes, return 0.')).toBe('Yes, return 0.');
    expect(await answerTo('Is that fine to assume, only ASCII?', 'Yes, you can assume ASCII.')).toBe('Yes, you can assume ASCII.');
    expect(await answerTo("Can I use Python's built-in functions?", 'Sure, built-ins are fine.')).toBe('Sure, built-ins are fine.');
  });
});

describe('technique words a problem itself uses are not held against an answer', () => {
  it('a stack problem may say "stack"; another problem may not', () => {
    const STACK: Problem = { ...TEST_PROBLEM, title: 'Min Stack', statement: 'Design a stack that returns its minimum.' };
    expect(guardTerms(STACK)).not.toContain('stack');
    expect(guardTerms(TEST_PROBLEM)).toContain('stack');
    expect(guardTerms(TEST_PROBLEM)).toEqual(expect.arrayContaining(avoidTerms(TEST_PROBLEM)));
    expect(leaksApproach('Yes, the min stack keeps every value.', guardTerms(STACK))).toBe(false);
  });
});
