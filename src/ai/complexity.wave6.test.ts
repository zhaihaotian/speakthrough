// Wave 6 (verify m-list, "still open, not assigned" after NM3): one value for both labels, and the
// label after "for".
import { describe, expect, it } from 'vitest';
import { extractComplexity } from './complexity';

describe('wave 6: "time and space are both O(n)" names both', () => {
  it.each([
    ['time and space are both O(n)', 'O(n)', 'O(n)'],
    ['both time and space are O(n)', 'O(n)', 'O(n)'],
    ['the time and space complexity are both O of n', 'O(n)', 'O(n)'],
    ['time and space complexity is O(n)', 'O(n)', 'O(n)'],
    ['the time and the space are both linear', 'O(n)', 'O(n)'],
    ['I think time and space would both be O of n times k', 'O(k*n)', 'O(k*n)'],
    ['it is O(n) for both time and space', 'O(n)', 'O(n)'],
    ['O(n) for time and space', 'O(n)', 'O(n)'],
    ["it's O(n) time and space", 'O(n)', 'O(n)'],
    ['the time and space complexity is n times k', 'O(k*n)', 'O(k*n)'],
  ])('%s', (said, time, space) => {
    expect(extractComplexity(said)).toEqual({ time, space });
  });
});

describe('wave 6: "O(n) for time and O(1) for space"', () => {
  it.each([
    ['O(n) for time and O(1) for space', 'O(n)', 'O(1)'],
    ['O of n for time and O of one for space', 'O(n)', 'O(1)'],
    ['it is O(n) for the time and O(1) for the space', 'O(n)', 'O(1)'],
    ['O(1) for space and O(n) for time', 'O(n)', 'O(1)'],
    ['O(n) for the runtime, O(1) for memory', 'O(n)', 'O(1)'],
  ])('%s', (said, time, space) => {
    expect(extractComplexity(said)).toEqual({ time, space });
  });

  it('"for" with a structure still names space, and a label in front still wins', () => {
    expect(extractComplexity('O(n) time and O(n) for the dp array')).toEqual({ time: 'O(n)', space: 'O(n)' });
    expect(extractComplexity('time O(n) space O(1)')).toEqual({ time: 'O(n)', space: 'O(1)' });
  });

  it('"O(n) time and space O(1)": the second label belongs to the next value', () => {
    expect(extractComplexity('O(n) time and space O(1)')).toEqual({ time: 'O(n)', space: 'O(1)' });
    expect(extractComplexity('O(n) time and space is O(1)')).toEqual({ time: 'O(n)', space: 'O(1)' });
  });

  it('one label with "both" in another sense does not copy the value', () => {
    expect(extractComplexity('time is O(n) and we use both arrays')).toEqual({ time: 'O(n)', space: null });
    expect(extractComplexity('the space is O(n), it is the same for both loops')).toEqual({ time: null, space: 'O(n)' });
  });
});

// Wave 6 review M1: two values after the pair are split in its order, not both given the first.
describe('wave 6 review: "time and space are X and Y"', () => {
  it.each([
    ['The time and space complexity are O(n*k) and O(n) respectively.', 'O(k*n)', 'O(n)'],
    ['time and space are O(n) and O(1)', 'O(n)', 'O(1)'],
    ['time and space: O(n), O(1)', 'O(n)', 'O(1)'],
    ['time and space complexity O(n) and O(1)', 'O(n)', 'O(1)'],
    ['the time and space are O(n log n) and O(n)', 'O(n log n)', 'O(n)'],
    ['space and time are O(1) and O(n)', 'O(n)', 'O(1)'],
  ])('%s', (said, time, space) => {
    expect(extractComplexity(said, 'complexity')).toEqual({ time, space });
  });

  it('one value after the pair still names both', () => {
    expect(extractComplexity('time and space are both O(n)', 'complexity')).toEqual({ time: 'O(n)', space: 'O(n)' });
    expect(extractComplexity('time and space complexity is O(n)', 'complexity')).toEqual({ time: 'O(n)', space: 'O(n)' });
    expect(extractComplexity('time and space are O(n) and the brute force was O(n^2)', 'complexity')).toEqual({ time: 'O(n)', space: 'O(n)' });
  });
});

// Wave 6 review M3: a quantifier after "for" is not a data structure; these are time claims.
describe('wave 6 review: "O(n) for the whole array" is time', () => {
  it.each([
    ['it is O(n) for the whole array', 'O(n)', null],
    ['O(1) for each hash map lookup', 'O(1)', null],
    ['O(n) for every list', 'O(n)', null],
    ["It's one pass, O(n) for the whole array.", 'O(n)', null],
  ])('%s', (said, time, space) => {
    expect(extractComplexity(said)).toEqual({ time, space });
  });

  it('a naming word still makes it space', () => {
    expect(extractComplexity('it would be O(n) for the dp array')).toEqual({ time: null, space: 'O(n)' });
    expect(extractComplexity('O(n) for the visited set')).toEqual({ time: null, space: 'O(n)' });
  });
});
