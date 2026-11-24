import { describe, expect, it } from 'vitest';
import { CODE_V1, CODE_V2, SCRIPTED_BRAIN, SCRIPTED_BRAIN_NO_COLON } from './fixtures/evidenceCoinChange';
import { spokenCode, spokenText } from './spokenCode';

const SYMBOLS = /[`[\]()=+*/%<>:_#{}\\]/;

describe('decision 6 (wave 4): code read aloud', () => {
  it('decision 6: the examples of the decision', () => {
    expect(spokenCode('dp[i - value] + 1')).toBe('dp of i minus value, plus 1');
    expect(spokenCode('if dp[amount] == 999999 :')).toBe('if dp of amount equals 999999');
    expect(spokenCode('min_coins')).toBe('min coins');
  });

  it('decision 6: every line of both code versions of the evidence, read aloud, has no symbol left', () => {
    const lines = [...CODE_V1.split('\n'), ...CODE_V2.split('\n')].map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const spoken = spokenCode(line);
      expect(spoken, line).not.toMatch(SYMBOLS);
      expect(spoken.trim(), line).not.toBe('');
    }
    expect(spokenCode('dp[i] = min(dp[i] , dp[i - value] + 1)')).toBe('dp of i is set to min of dp of i, dp of i minus value, plus 1');
    expect(spokenCode('return dp[amount]')).toBe('return dp of amount');
    expect(spokenCode('dp = [999999] * amount ')).toBe('dp is set to a list of 999999, times amount');
    expect(spokenCode('for i in range(1,amount + 1) : ')).toBe('for i in range of 1, amount plus 1');
    expect(spokenCode('return -1 ')).toBe('return minus 1');
  });

  it('decision 6: the scripted interviewer lines of the evidence: the voice gets words, the code spans as speech', () => {
    const says = [...Object.values(SCRIPTED_BRAIN), ...Object.values(SCRIPTED_BRAIN_NO_COLON)].map((v) => v.say).filter((s): s is string => !!s);
    for (const say of says) {
      const spoken = spokenText(say);
      expect(spoken, say).not.toContain('`');
      // Every span became words: no bracket or operator from inside a span survives.
      for (const [, code] of say.matchAll(/`([^`]*)`/g)) expect(spokenCode(code ?? ''), code).not.toMatch(SYMBOLS);
    }
    expect(spokenText(SCRIPTED_BRAIN[34]?.say ?? '')).toBe(
      'Line 11, if dp of amount equals 999999, parses fine. What do you think caused the IndexError on line 10 in the last run?',
    );
    expect(spokenText(SCRIPTED_BRAIN_NO_COLON[34]?.say ?? '')).toBe(
      "Line 11, if dp of amount equals 999999, does not parse: Python says expected ':'. What does that line need?",
    );
    // Wave 5 (item 5) retires "text outside the spans is left as written": a test input there is
    // read as words too.
    expect(spokenText(SCRIPTED_BRAIN[33]?.say ?? '')).toContain('coins 2, amount 3. How long is dp there');
  });

  it('decision 6: other shapes: calls, nested subscripts, strings, empty lists, complexity', () => {
    expect(spokenCode('len(coins)')).toBe('the length of coins');
    expect(spokenCode("float('inf')")).toBe('float of infinity');
    expect(spokenCode('dp[coins[j]]')).toBe('dp of coins of j');
    expect(spokenCode('grid[i][j]')).toBe('grid of i of j');
    expect(spokenCode('seen = []')).toBe('seen is set to an empty list');
    expect(spokenCode('O(amount * len(coins))')).toBe('O of amount times the length of coins');
    expect(spokenCode('count += 1')).toBe('count increases by 1');
    expect(spokenCode('a != b')).toBe('a does not equal b');
    expect(spokenText('No code here.')).toBe('No code here.');
    expect(spokenText('A stray ` mark')).toBe('A stray  mark');
  });
});

describe('wave 5, item 5: more code read aloud', () => {
  it('item 5: powers, empty dictionaries and lists, big numbers', () => {
    expect(spokenCode('O(n^2)')).toBe('O of n squared');
    expect(spokenCode('n ** 3')).toBe('n cubed');
    expect(spokenCode('O(2^n)')).toBe('O of 2 to the power of n');
    expect(spokenCode('memo = {}')).toBe('memo is set to an empty dictionary');
    expect(spokenCode('[]')).toBe('an empty list');
    expect(spokenCode('1e9')).toBe('one billion');
    expect(spokenCode('x = 1e6')).toBe('x is set to one million');
    expect(spokenCode('2e5')).toBe('2 times 10 to the power of 5');
  });

  it('item 5: slices', () => {
    expect(spokenCode('nums[i:j]')).toBe('nums from i to j');
    expect(spokenCode('s[::-1]')).toBe('s reversed');
    expect(spokenCode('nums[:k]')).toBe('nums up to k');
    expect(spokenCode('nums[i:]')).toBe('nums from i on');
  });

  it('item 5: a group in brackets keeps its grouping', () => {
    expect(spokenCode("dp = [float('inf')] * (amount + 1)")).toBe('dp is set to a list of float of infinity, times the sum of amount and 1');
    expect(spokenCode('(a + b) * c')).toBe('the sum of a and b, times c');
    expect(spokenCode('(i - 1) * 2')).toBe('i minus 1, times 2');
    // A call is not a group.
    expect(spokenCode('min(a + b, c)')).toBe('min of a plus b, c');
  });

  it('item 5: "Line 10 is <assignment>" reads "Line 10 sets … to …"; a statement reads "says"', () => {
    expect(spokenText('Line 10 is `dp[i] = min(dp[i] , dp[i - value] + 1)`.'))
      .toBe('Line 10 sets dp of i to min of dp of i, dp of i minus value, plus 1.');
    expect(spokenText('Line 11 is `if dp[amount] == 999999 :`, and Python reads it fine.'))
      .toBe('Line 11 says if dp of amount equals 999999, and Python reads it fine.');
    expect(spokenText('Line 5 is `dp`.')).toBe('Line 5 is dp.');
  });

  it('item 5: a test input outside backticks is read as words; the transcript text is not touched', () => {
    const line = 'Most tests pass now, 11 of 15, but coins = [3, 7], amount = 0 fails: line 5 raises an IndexError.';
    expect(spokenText(line)).toBe('Most tests pass now, 11 of 15, but coins 3 and 7, amount 0 fails: line 5 raises an IndexError.');
    expect(spokenText("Let's try coins = [2], amount = 3: your code raises an IndexError.")).toBe("Let's try coins 2, amount 3: your code raises an IndexError.");
    expect(spokenText('nums = [], s = "abc"')).toBe('nums an empty list, s abc');
    expect(line).toContain('coins = [3, 7]');
  });
});
