import { describe, expect, it } from 'vitest';
import { extractComplexity } from './complexity';
import { classifyUtterance } from './tasks/classifyUtterance';

describe('extractComplexity', () => {
  it.each([
    ["That's O(n) time and O(k) space.", 'O(n)', 'O(k)'],
    ["The simplest way is to try every starting point. That's O(n²).", 'O(n^2)', null],
    ['Okay, I think this version is O(n), because we only go one time.', 'O(n)', null],
    ['the time complexity is o of n squared and the space is o of one', 'O(n^2)', 'O(1)'],
    ['so this one runs in o of n log n time i think', 'O(n log n)', null],
    ['space is O(1) and time is O(n)', 'O(n)', 'O(1)'],
    ['it uses O(n) extra space', null, 'O(n)'],
    ['O(n) time, O(1) space', 'O(n)', 'O(1)'],
    ['big o of n times m for the time', 'O(m*n)', null],
    ['it is linear time and constant space', 'O(n)', 'O(1)'],
    ['the time complexity is quadratic', 'O(n^2)', null],
    ['i think it is n squared', 'O(n^2)', null],
    ['oh of n i believe', 'O(n)', null],
    ['Still O(n).', 'O(n)', null],
    ['yes i think it is still o of n time', 'O(n)', null],
    ['O(n log n) because of the sort, and O(n) memory', 'O(n log n)', 'O(n)'],
    ['we need a map of size k so O(k) for the map', null, 'O(k)'],
  ])('%s', (utterance, time, space) => {
    expect(extractComplexity(utterance)).toEqual({ time, space });
  });

  it('takes a bare value as space when the interviewer just asked for the space complexity', () => {
    expect(extractComplexity('O(k), where k is the number of distinct characters', 'spaceComplexity')).toEqual({ time: null, space: 'O(k)' });
    expect(extractComplexity('O(k), where k is the number of distinct characters', 'timeComplexity')).toEqual({ time: 'O(k)', space: null });
  });

  it('takes two bare values as time then space only when both were asked for', () => {
    expect(extractComplexity('o of n and o of one', 'complexity')).toEqual({ time: 'O(n)', space: 'O(1)' });
    // Without that context the second value is usually a comparison, not the space.
    expect(extractComplexity('this is O(n), the brute force was O(n^2)')).toEqual({ time: 'O(n)', space: null });
  });

  it.each([
    'I will use a hash map to remember the place of every char.',
    'Can the string be empty? And is it case-sensitive?',
    'the order of the characters matters',
    'I do a linear scan with a constant called limit',
    'the window size is constant here',
    'at the second b, left moves to 2',
    'oh I see, of course',
    '',
  ])('finds nothing in %j', (utterance) => {
    expect(extractComplexity(utterance)).toEqual({ time: null, space: null });
  });

  it('stops a spoken expression at the first word that is not part of it', () => {
    expect(extractComplexity('o of n i think').time).toBe('O(n)');
    expect(extractComplexity('o of n we visit each element once').time).toBe('O(n)');
    expect(extractComplexity('o of n log').time).toBe('O(n)');
    expect(extractComplexity('o of the').time).toBeNull();
  });

  // N4 (wave 4): what Chrome's recogniser writes for spoken complexity, and words as factors.
  it.each([
    ['It is o n times k time and o n space', 'O(k*n)', 'O(n)'],
    ['o of n', 'O(n)', null],
    ['big o n squared', 'O(n^2)', null],
    ['The time is O of amount times number of coins and the space is O of amount', 'O(amount * coins)', 'O(amount)'],
    ['The time is O(amount times coins) and the space is O(amount)', 'O(amount * coins)', 'O(amount)'],
    ['O(amount * coins) time', 'O(amount * coins)', null],
    ['so it is o of amount squared', 'O(amount^2)', null],
    ['o of n times coins time', 'O(n * coins)', null],
  ])('N4: %s', (utterance, time, space) => {
    expect(extractComplexity(utterance)).toEqual({ time, space });
  });

  it('N4: never builds a product of single letters out of a word', () => {
    for (const u of ['O(amount times coins)', 'O of amount times number of coins', 'it is O(length of the string) time']) {
      const { time, space } = extractComplexity(u);
      for (const value of [time, space]) if (value) expect(value).not.toMatch(/[a-z]\*[a-z]\*[a-z]/);
    }
  });

  it.each([
    'oh of course',
    'o of the',
    'big o is hard for me',
    'I put an o in the string',
    'the answer is o',
  ])('N4: finds nothing in %j', (utterance) => {
    expect(extractComplexity(utterance)).toEqual({ time: null, space: null });
  });

  // Wave 4 review M1: hesitation words after "O of" are skipped, never read as the complexity.
  it.each([
    ['the time is O of like n squared and the space is O of n', 'O(n^2)', 'O(n)'],
    ['it is O of like n squared', 'O(n^2)', null],
    ['O of um n time and O of one space', 'O(n)', 'O(1)'],
    ['I think O of well n', 'O(n)', null],
    ['O of probably n times k', 'O(k*n)', null],
    ['O of kind of n squared', 'O(n^2)', null],
    ['O of uh amount times coins', 'O(amount * coins)', null],
    ['the space is O of really n', null, 'O(n)'],
  ])('M1: %s', (utterance, time, space) => {
    expect(extractComplexity(utterance, 'complexity')).toEqual({ time, space });
  });

  it.each([
    'O of basically linear',
    'O of whatever',
    'it is O of something we saw',
    'O K, so let me code',
    'o k so',
    'O k let me think',
  ])('M1/m1: finds nothing in %j', (utterance) => {
    expect(extractComplexity(utterance, 'complexity')).toEqual({ time: null, space: null });
  });

  it('m1: a bare "o k" counts when a complexity word follows', () => {
    expect(extractComplexity('o k time')).toEqual({ time: 'O(k)', space: null });
    expect(extractComplexity('it is o n times k time and o k space')).toEqual({ time: 'O(k*n)', space: 'O(k)' });
  });

  it('M1: a lone word factor counts only next to time, space or complexity', () => {
    expect(extractComplexity('the space is O of amount')).toEqual({ time: null, space: 'O(amount)' });
    expect(extractComplexity('O of amount time')).toEqual({ time: 'O(amount)', space: null });
    expect(extractComplexity('O of the amount')).toEqual({ time: 'O(amount)', space: null });
  });

  it('N4: a spoken claim that answers the complexity question is labelled as complexity by layer 1', () => {
    for (const utterance of ['It is o n times k time and o n space', 'The time is O of amount times number of coins and the space is O of amount']) {
      const r = classifyUtterance.rule?.({ utterance, recent: [], pending: 'complexity', coding: true, edgeCases: [] });
      expect(r?.category === 'complexity' || r?.also.includes('complexity'), utterance).toBe(true);
      expect(r?.time, utterance).not.toBeNull();
      expect(r?.space, utterance).not.toBeNull();
    }
  });
});
