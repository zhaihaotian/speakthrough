// Wave 7, session package, m3 of the wave-6 check: one assignment outside backticks, in a sentence
// that is not a test input, is read with "is". Failed on the wave-7 baseline (f119f67).

import { describe, expect, it } from 'vitest';
import { spokenText } from './spokenCode';

describe('m3: a lone assignment in a sentence', () => {
  it.each([
    ['If n = 10^5, is O(n^2) fast enough?', 'If n is 10 to the power of 5, is O of n squared fast enough?'],
    ['When amount = 0, what do you return?', 'When amount is 0, what do you return?'],
    ['Since k = 1e9, a loop over k is too slow.', 'Since k is one billion, a loop over k is too slow.'],
  ])('%s', (line, spoken) => {
    expect(spokenText(line)).toBe(spoken);
  });

  it.each([
    ["Let's try coins = [2], amount = 3: your code raises an IndexError.", "Let's try coins 2, amount 3: your code raises an IndexError."],
    ['Most tests pass now, but coins = [3, 7], amount = 0 fails.', 'Most tests pass now, but coins 3 and 7, amount 0 fails.'],
    ['Try amount = 0.', 'Try amount 0.'],
    ['What happens with n = 5?', 'What happens with n 5?'],
    ['Try s = "abc", t = "" there.', 'Try s abc, t an empty string there.'],
  ])('guard: an input list keeps its reading: %s', (line, spoken) => {
    expect(spokenText(line)).toBe(spoken);
  });
});
