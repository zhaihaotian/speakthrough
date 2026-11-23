import { describe, expect, it } from 'vitest';
import { extractComplexity } from './complexity';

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
});
