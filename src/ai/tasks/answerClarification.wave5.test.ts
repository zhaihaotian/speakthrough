// Wave 5 (verify-acceptance N9): "how many coins" asks for one count. The rule answers with the
// count clause alone, not every limit in the fact, also when the recogniser misheard the noun.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { turnText } from '@/session/fixtures/evidenceCoinChange';
import { COIN_NOTES } from '../evidence/brainMoments';
import { answerClarification as task } from './answerClarification';
import { narrowFact } from './factClauses';

type In = TaskIO['answerClarification']['in'];

const SIZES = 'There are at most 12 coin values, each at most 10,000, and the amount is at most 20,000.';
const coin = (question: string): In => ({
  question, recent: [], statement: COIN_NOTES.statement, examples: COIN_NOTES.examples, avoid: [], secLeft: 1500,
  facts: COIN_NOTES.facts.map((fact) => ({
    fact, keywords: fact === SIZES ? ['how large', 'how big', 'how many coins', 'maximum', 'upper bound', 'limit', 'range'] : [],
  })),
});
const COUNT = 'There are at most 12 coin values.';

describe('N9: "how many coins" gets the one fact about the number of coin values', () => {
  it('evidence turn ending at segment 2 (said at 29-36 s), heard and draft ("how many consent")', () => {
    expect(COIN_NOTES.facts).toContain(SIZES);
    for (const question of [turnText(2, 'heard'), turnText(2, 'draft'), 'ok so Coins is Like how many consent will it have']) {
      expect(task.rule!(coin(question)).answer, question).toBe(COUNT);
    }
  });

  it('other ways to ask the count', () => {
    for (const question of ['how many coins', 'how many coins can there be', 'how many coin values can there be', 'like how many coins will it have']) {
      expect(task.rule!(coin(question)).answer, question).toBe(COUNT);
    }
  });

  it('a question that asks more than the count still gets what it asked', () => {
    expect(task.rule!(coin('how many coins are there and how big is the amount')).answer).toBe(SIZES);
    expect(task.rule!(coin('what is the maximum of the amount')).answer).toBe('The amount is at most 20,000.');
    expect(task.rule!(coin('how big can the input get')).answer).toBe(SIZES);
  });

  it('a "how many" whose noun belongs to another clause is not answered with the count', () => {
    expect(narrowFact('how many amounts are there', 'There are at most 5 lists, and the amount is at most 9.')).toBe('The amount is at most 9.');
    expect(narrowFact('how many times can I use a coin', SIZES)).toBe(SIZES);
  });
});

// The bank's own facts, so a later wording change in the bank is tested too.
const bank = (id: string, question: string): string => {
  const p = JSON.parse(readFileSync(`src/content/problems/${id}.json`, 'utf8')) as {
    statement: string; examples: { input: string }[]; hidden: { constraints: { fact: string; keywords: string[] }[] };
  };
  return task.rule!({
    question, recent: [], statement: p.statement, examples: p.examples.map((e) => e.input), avoid: [], secLeft: 1500,
    facts: p.hidden.constraints.map((c) => ({ fact: c.fact, keywords: c.keywords })),
  } as unknown as In).answer;
};

describe('wave 5 review: the count answer never cuts a number or the part that was asked', () => {
  it('MAJOR-1: "1,000" is one number, not a place to cut', () => {
    // Wave 6 review m5: the spoken answer keeps the parameter name `s` in lower case.
    const whole = 's has at most 100,000 characters and t at most 1,000.';
    expect(bank('minimum-window-substring', 'how many characters can t have')).toBe(whole);
    expect(bank('minimum-window-substring', 'how many characters can s and t have')).toBe(whole);
    expect(narrowFact('how many characters can t have', whole)).toBe('S has at most 100,000 characters and t at most 1,000.');
  });

  it('m1: a "how many" about each item keeps the part about each item', () => {
    const fact = 'The list has at most 100,000 numbers, each between minus 10,000 and 10,000.';
    expect(bank('maximum-subarray', 'how many digits can each number have')).toBe(fact);
    expect(bank('maximum-subarray', 'how many bits do the values need')).toBe(fact);
    // The count alone still answers the count.
    expect(bank('maximum-subarray', 'how many numbers are in the list')).toBe('The list has at most 100,000 numbers.');
    expect(task.rule!(coin('how many values can a coin have')).answer).toBe(COUNT);
    expect(task.rule!(coin('how many digits can each coin value have')).answer).toBe('There are at most 12 coin values, each at most 10,000.');
  });
});
