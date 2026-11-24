// Wave 6 (verify M4, the owner's "canned deflection"): the rule answers plain questions from the
// notes and the statement. The rows of the verifier's probe (scen/clar.txt) are the cases; the
// facts are the bank's own, with their keywords, as the session passes them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { DEFLECTION, UP_TO_YOU, answerClarification as task } from './answerClarification';

type In = TaskIO['answerClarification']['in'];

interface BankProblem {
  statement: string; examples: { input: string; output: string }[]; hidden: { constraints: { fact: string; keywords: string[] }[] };
}
const load = (id: string): BankProblem => JSON.parse(readFileSync(`src/content/problems/${id}.json`, 'utf8')) as BankProblem;
const ask = (id: string, question: string): string => {
  const p = load(id);
  return task.rule!({
    question, recent: [], statement: p.statement, examples: p.examples.map((e) => `${e.input} → ${e.output}`), avoid: [], secLeft: 1200,
    facts: p.hidden.constraints.map((c) => ({ fact: c.fact, keywords: c.keywords })),
  } as In).answer;
};
const coin = (question: string): string => ask('coin-change', question);

const AMOUNT_MAX = 'The amount is at most 20,000.';
const POSITIVE = 'Every coin value is a positive integer.';
const RETURN_RULE = 'Return the smallest number of coins that add up to exactly amount, or -1 if no combination of coins does.';

describe('M4: largest / biggest / max / highest get the "at most" fact of that noun', () => {
  it.each([
    'What is the largest amount?', 'what is the largest amount', 'what is the biggest amount', 'what is the highest amount',
    'what is the max amount', 'what is the maximum amount', 'how big can the amount be',
  ])('%s', (question) => {
    expect(coin(question)).toBe(AMOUNT_MAX);
  });

  it('the noun picks the clause', () => {
    expect(coin('what is the largest coin')).toBe('There are at most 12 coin values, each at most 10,000.');
    expect(ask('climbing-stairs', 'what is the biggest n')).toBe('n can be as large as 20,000.');
    expect(ask('merge-intervals', 'what is the largest number of intervals')).toBe('There are at most 15,000 intervals.');
  });
});

describe('M4: "can the coins be zero / negative" gets the positive-integer fact', () => {
  it.each(['can the coins be zero', 'can a coin be zero', 'can a coin be negative', 'can the coin values be zero', 'are the coins positive', 'is there a coin of zero'])('%s', (question) => {
    expect(coin(question)).toBe(POSITIVE);
  });

  it('"can the amount be zero" still gets the amount fact', () => {
    expect(coin('can the amount be zero')).toBe('The amount can be zero. No coins are needed for it, so return 0.');
    expect(coin('what if the amount is zero')).toBe('The amount can be zero. No coins are needed for it, so return 0.');
  });

  it('"zero based" is not a question about zero values', () => {
    expect(ask('binary-search', 'is the index zero based')).toBe('Indexes start at zero.');
  });
});

describe('M4: "what should I return if it is impossible" gets the statement\'s return rule', () => {
  it.each([
    'what should I return if it is impossible',
    'what do I return if the amount cannot be made',
    "what if it can't be made, what should I return",
    'what is the output when there is no way to make the amount',
    'if no combination works what do I return',
  ])('%s', (question) => {
    expect(coin(question)).toBe(RETURN_RULE);
  });

  it('a bank fact about the impossible case wins over the statement', () => {
    expect(ask('minimum-window-substring', 'what should I return if it is impossible')).toBe('If no valid window exists, return 0. That includes the case where t is longer than s.');
  });

  it('the same holds for another problem whose statement names the missing case', () => {
    expect(ask('binary-search', 'what should I return if the target is not found'))
      // Wave 6 review m2: only the clause that names the case, not the 40-word statement sentence.
      .toBe('Return -1 if it is not in nums.');
  });

  it('a plain "what should I return" is answered by the statement when no fact covers it', () => {
    expect(coin('what should I return')).toBe(RETURN_RULE);
    // A bank fact about the return value still answers first.
    expect(ask('house-robber', 'what should I return')).toBe('Return only the total, not which houses were robbed.');
  });
});

describe('M4: the other rows of the probe keep their answers', () => {
  it.each([
    ['how many coins will it have', 'There are at most 12 coin values.'],
    ['is the coin list sorted', 'The coins are not sorted: the values come in no particular order.'],
    ['can there be duplicate coins', 'Every coin value is a positive integer, and the values are all distinct: no duplicates.'],
  ])('%s', (question, answer) => {
    expect(coin(question)).toBe(answer);
  });

  it('the deflection stays for what the notes and the statement do not answer', () => {
    expect(coin('should I use dynamic programming')).toBe(DEFLECTION);
    expect(coin('will the input come from a file')).toBe(UP_TO_YOU);
  });
});

// Wave 6 review M2: a zero / negative question about the amount or the answer got the coin-value
// fact, which a listener takes as "zero is not allowed". The amount-zero case is a hidden test.
describe('wave 6 review: "zero" answers the thing the question names', () => {
  const AMOUNT_ZERO = 'The amount can be zero. No coins are needed for it, so return 0.';
  it.each([
    'is zero a valid amount', 'can the answer be zero', 'can the result be zero',
    'what should I return if the amount is negative', 'can the amount be negative', 'what if amount equals 0',
  ])('%s', (question) => {
    expect(coin(question)).toBe(AMOUNT_ZERO);
  });

  it('questions about the coins still get the coin-value fact', () => {
    expect(coin('can a coin be zero')).toBe(POSITIVE);
    expect(coin('can a value be zero')).toBe(POSITIVE);
    expect(coin('can a coin be negative')).toBe(POSITIVE);
  });

  it('other banks keep their sign answers', () => {
    expect(ask('house-robber', 'can a house have zero money')).toBe('Every amount is a non-negative integer. Zero is possible; negative amounts are not.');
    expect(ask('two-sum', 'can the target be zero')).toBe('The numbers and the target can be negative, zero or positive.');
    expect(ask('climbing-stairs', 'can n be zero')).toBe('n is at least 1. You do not need to handle zero or negative values.');
  });
});

// Wave 6 review m1-m3: the statement's return words, short and only for a return question.
describe('wave 6 review: return answers from the statement', () => {
  it('"Otherwise return False" comes with the sentence before it', () => {
    expect(ask('valid-anagram', 'what if there is no answer')).toBe('Return True if t is an anagram of s. Otherwise return False.');
    expect(ask('valid-palindrome', 'what if no solution exists')).toMatch(/^Return True if .+\. Otherwise return False\.$/);
  });

  it('a long sentence is cut to the clause that names the case', () => {
    expect(ask('search-in-rotated-sorted-array', 'what should I return if the target is not found')).toBe('Return -1 if it is not there.');
  });

  it('a plain return ask drops the "Given …" setup', () => {
    expect(ask('binary-search', 'what should I return')).toBe('Return a list with one entry per target: the index of that target in nums, or -1 if it is not in nums.');
    expect(ask('valid-anagram', 'what should I return')).toBe('Return True if t is an anagram of s.');
  });

  it.each([
    ['best-time-to-buy-and-sell-stock', 'is the output sorted'],
    ['two-sum', 'can I return early'],
    ['two-sum', 'what is the result for the first example'],
  ])('%s: "%s" is not a return question', (id, question) => {
    expect(ask(id, question)).not.toMatch(/^Return\b|^Given\b/);
  });
});
