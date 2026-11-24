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
    // Text outside the spans is left as written.
    expect(spokenText(SCRIPTED_BRAIN[33]?.say ?? '')).toContain('coins = [2], amount = 3. How long is dp there');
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
