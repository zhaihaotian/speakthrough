// Fix wave 3 (verify-acceptance m3, m10): the rule answers only the clause that was asked about,
// and the last-resort line is not a deflection.
import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { turnText } from '@/session/fixtures/evidenceCoinChange';
import { COIN_NOTES } from '../evidence/brainMoments';
import { json } from '../testing';
import { UP_TO_YOU, answerClarification as task } from './answerClarification';
import { narrowFact } from './factClauses';

type In = TaskIO['answerClarification']['in'];

const COIN_FACTS: In['facts'] = COIN_NOTES.facts.map((fact) => ({ fact, keywords: [] }));
const SIZES = 'There are at most 12 coin values, each at most 10,000, and the amount is at most 20,000.';
const coin = (question: string): In => ({
  question, recent: [], statement: COIN_NOTES.statement, examples: COIN_NOTES.examples, avoid: [], secLeft: 1500,
  facts: COIN_FACTS.map((entry) => (entry.fact === SIZES ? { fact: SIZES, keywords: ['how large', 'how big', 'how many coins', 'maximum', 'upper bound', 'limit', 'range'] } : entry)),
});

describe('ACC-m3: a clarifying answer gives only the clause the question asks about', () => {
  it('"what is the maximum of the amount" gets the amount fact alone (evidence segment 3, said at 59.8 s, heard and draft)', () => {
    expect(COIN_FACTS.some((entry) => entry.fact === SIZES)).toBe(true);
    for (const question of [turnText(3, 'heard'), turnText(3, 'draft'), 'what is the maximum of the amount']) {
      expect(task.rule!(coin(question)).answer, question).toBe('The amount is at most 20,000.');
    }
  });

  it('a question about the coins gets the coin clause; a question about the whole input gets the whole fact', () => {
    // Wave 5 (N9): a "how many" question gets the count alone, without the size of each coin.
    expect(task.rule!(coin('how many coin values can there be')).answer).toBe('There are at most 12 coin values.');
    expect(task.rule!(coin('how large can a coin value be')).answer).toBe('There are at most 12 coin values, each at most 10,000.');
    expect(task.rule!(coin('how big can the input get')).answer).toBe(SIZES);
    expect(task.rule!(coin('how many coins are there and how big is the amount')).answer).toBe(SIZES);
  });

  it('never cuts a clause that leans on the one before it', () => {
    // "they" points back at the first clause: without it the answer means nothing.
    expect(narrowFact('can they be negative', 'The values are integers, and they can be negative.')).toBe('The values are integers, and they can be negative.');
    // Two sentences already stand alone; the sentence split is not this function's job.
    expect(narrowFact('what about zero', 'The amount can be zero. No coins are needed for it, so return 0.')).toBe('The amount can be zero. No coins are needed for it, so return 0.');
    expect(narrowFact('are the values distinct', 'Every coin value is a positive integer, and the values are all distinct: no duplicates.'))
      .toBe('The values are all distinct: no duplicates.');
    expect(narrowFact('can a coin value be negative', 'Every coin value is a positive integer, and the values are all distinct: no duplicates.'))
      .toBe('Every coin value is a positive integer.');
  });
});

describe('review MAJOR-1: a question in other words than the fact gets the whole fact, not the wrong half', () => {
  const VALUES = 'Every coin value is a positive integer, and the values are all distinct: no duplicates.';
  const bank = (question: string): In => ({ ...coin(question), facts: [
    { fact: VALUES, keywords: ['positive', 'negative', 'coin of zero', 'duplicate', 'duplicates', 'distinct', 'unique', 'same value twice'] },
    ...coin(question).facts.filter((entry) => entry.fact !== VALUES),
  ] });

  it('duplicates questions on coin-change never get "Every coin value is a positive integer." alone', () => {
    for (const question of ['are the coin values unique', 'can the same coin value appear twice', 'are coin values repeated']) {
      const answer = task.rule!(bank(question)).answer;
      expect(answer, question).toMatch(/distinct: no duplicates/);
      expect(answer, question).not.toBe('Every coin value is a positive integer.');
    }
  });

  it('a limit word ("maximum", "how big") names every limit clause, so the subject still picks one', () => {
    expect(narrowFact('how big can the amount be', SIZES)).toBe('The amount is at most 20,000.');
    expect(narrowFact('can you tell me the maximum of the amount', SIZES)).toBe('The amount is at most 20,000.');
  });
});

describe('ACC-m10: the last-resort answer', () => {
  it('is "I\'d take the simplest reading. What would you assume?", never "up to you"', () => {
    expect(UP_TO_YOU).toBe("I'd take the simplest reading. What would you assume?");
    const uncovered = task.rule!(coin('will several threads call this at once')).answer;
    expect(uncovered).toBe("I'd take the simplest reading. What would you assume?");
    expect(uncovered).not.toMatch(/up to you/i);
    // A model that declines in the old words is replaced by the new line, too.
    expect(task.parse(json({ answer: "That's up to you. Tell me what you'd assume." }), coin('will several threads call this at once')).answer)
      .toBe("I'd take the simplest reading. What would you assume?");
  });

  it('the prompt no longer teaches the model "up to you"', () => {
    expect(task.system).not.toMatch(/up to you/i);
  });
});
