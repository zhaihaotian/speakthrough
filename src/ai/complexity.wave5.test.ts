// Wave 5 (verify-acceptance NM3, m6): a label in front of a value binds to that value, and the
// spoken forms the wave-4 re-check still missed.
import { describe, expect, it } from 'vitest';
import { extractComplexity } from './complexity';

describe('NM3: a label directly before a value binds to that value', () => {
  it.each([
    ['time is O(n*k), space is O(n)', 'O(k*n)', 'O(n)'],
    ['time O(n) space O(1)', 'O(n)', 'O(1)'],
    ['time O of n, space O of one', 'O(n)', 'O(1)'],
    ['time O of n times k, space O of n', 'O(k*n)', 'O(n)'],
    ['time: O(n), space: O(1)', 'O(n)', 'O(1)'],
    ['time complexity O(n) and space complexity O(1)', 'O(n)', 'O(1)'],
    ['space is O(1), time is O(n)', 'O(n)', 'O(1)'],
  ])('%s', (said, time, space) => {
    expect(extractComplexity(said)).toEqual({ time, space });
  });

  it('a label after the value still binds when no label comes before it', () => {
    expect(extractComplexity('O of um n time and O of one space')).toEqual({ time: 'O(n)', space: 'O(1)' });
    expect(extractComplexity('O(n) time, O(1) space')).toEqual({ time: 'O(n)', space: 'O(1)' });
    expect(extractComplexity('O of n time, space O of one')).toEqual({ time: 'O(n)', space: 'O(1)' });
  });
});

describe('m6: smaller spoken misses', () => {
  it('"O of two to the n" is O(2^n), not O(2)', () => {
    expect(extractComplexity('O of two to the n').time).toBe('O(2^n)');
    expect(extractComplexity('it is O of 2 to the power of n time').time).toBe('O(2^n)');
    expect(extractComplexity('O of two to the power n').time).toBe('O(2^n)');
  });

  it('a claim without "O of" after "the time complexity is" is read in the candidate\'s terms', () => {
    expect(extractComplexity('The time complexity is amount times the number of coins and the space complexity is linear in the amount'))
      .toEqual({ time: 'O(amount * coins)', space: 'O(n)' });
    expect(extractComplexity('the time complexity is n times k').time).toBe('O(k*n)');
  });

  it('a lone word after "the time complexity is" is not a claim', () => {
    expect(extractComplexity('the time complexity is something I need to think about')).toEqual({ time: null, space: null });
    expect(extractComplexity('the time complexity is the main thing here')).toEqual({ time: null, space: null });
    expect(extractComplexity('the time complexity is it depends')).toEqual({ time: null, space: null });
  });

  it('"O of s times n where s is the amount" is a claim', () => {
    expect(extractComplexity('so the complexity would be O of s times n where s is the amount').time).toBe('O(n*s)');
  });

  it('"OK" and "oh of course" stay speech', () => {
    expect(extractComplexity('O K so let me code')).toEqual({ time: null, space: null });
    expect(extractComplexity('oh of course I can')).toEqual({ time: null, space: null });
  });
});

describe('wave 5 review: label phrases, comparisons, spoken exponents', () => {
  it('m2: "at the same time" is not a time label', () => {
    expect(extractComplexity('it is O of n times k time and at the same time O of n space')).toEqual({ time: 'O(k*n)', space: 'O(n)' });
    expect(extractComplexity('O(n) time, and each time O(1) space')).toEqual({ time: 'O(n)', space: 'O(1)' });
    // The label itself still binds.
    expect(extractComplexity('space O(1), time O(n)')).toEqual({ time: 'O(n)', space: 'O(1)' });
  });

  it('m3: a comparison after "the time complexity is" is not a claim', () => {
    expect(extractComplexity('the time complexity is two times faster than brute force').time).toBeNull();
    expect(extractComplexity('the time complexity is n times better').time).toBeNull();
    expect(extractComplexity('the time complexity is amount times coins').time).toBe('O(amount * coins)');
  });

  it('m4: a spoken exponent is read', () => {
    expect(extractComplexity('O of n to the power of two').time).toBe('O(n^2)');
    expect(extractComplexity('O of n to the power of three time').time).toBe('O(n^3)');
    expect(extractComplexity('O of two to the n').time).toBe('O(2^n)');
  });
});
