// Wave 7 (verify M3, lead decision 4; the owner's "canned deflection"): a question about using an
// input item more than once is a question about the input. It is answered from the statement part
// that says so ("with an unlimited supply of each value") or from a bank fact, before the approach
// gate can deflect it. A problem that says nothing about it keeps the deflection.
// m6: a brain line that opens with "Good question." loses it before it is spoken.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { moment } from '../evidence/brainMoments';
import { json } from '../testing';
import { DEFLECTION, UP_TO_YOU, answerClarification as task } from './answerClarification';
import { parseBrain } from './interviewerTurn';

type In = TaskIO['answerClarification']['in'];

interface BankProblem {
  statement: string; examples: { input: string; output: string }[]; hidden: { constraints: { fact: string; keywords: string[] }[] };
}
const load = (id: string): BankProblem => JSON.parse(readFileSync(`src/content/problems/${id}.json`, 'utf8')) as BankProblem;
const input = (id: string, question: string): In => {
  const p = load(id);
  return {
    question, recent: [], statement: p.statement, examples: p.examples.map((e) => `${e.input} → ${e.output}`), avoid: ['dynamic programming', 'memo', 'greedy'], secLeft: 1200,
    facts: p.hidden.constraints.map((c) => ({ fact: c.fact, keywords: c.keywords })),
  };
};
const rule = (id: string, question: string): string => task.rule!(input(id, question)).answer;

const UNLIMITED = 'There is an unlimited supply of each value, so you can use each one as many times as you like.';

describe('M3: reusing an input item is an input question (coin change says "unlimited supply")', () => {
  it.each([
    'can I use the same coin more than once',
    'Can I use the same coin twice?',
    'can coins repeat',
    'can I reuse a coin',
    'is there a limit on how many of each coin',
    'is there a limit on how many of each coin I can use',
    'how many times can I use each coin',
  ])('%s', (question) => {
    expect(rule('coin-change', question)).toBe(UNLIMITED);
  });

  it('is answered before any model (prefilter), and a model answer cannot replace it', () => {
    const q = input('coin-change', 'can I use the same coin more than once');
    expect(task.prefilter!(q)).toEqual({ answer: UNLIMITED });
    expect(task.parse('{"answer":"What do you think? Walk me through your reasoning."}', q)).toEqual({ answer: UNLIMITED });
  });

  it('a bank fact about reuse answers it where the statement does not', () => {
    expect(rule('word-break', 'can I use the same word more than once')).toBe('You can use the same word again and again, as many times as you like.');
    expect(rule('two-sum', 'can I use the same element twice')).toBe("You can't use the same element twice. The two indexes must be different.");
  });
});

describe('M3 guards', () => {
  it('a problem whose statement and notes say nothing about reuse keeps the deflection', () => {
    expect(rule('climbing-stairs', 'can I use the same step more than once')).toBe(DEFLECTION);
    expect(rule('merge-intervals', 'can I use the same interval twice')).toBe(DEFLECTION);
  });

  it('reusing something that is not the input item is still about the approach', () => {
    expect(rule('coin-change', 'can I reuse the table for every amount')).toBe(UP_TO_YOU);
    expect(rule('coin-change', 'can I use dynamic programming more than once')).toBe(DEFLECTION);
  });

  it('a question about duplicate values in the input is not a reuse question', () => {
    expect(rule('coin-change', 'can there be duplicate coins')).toBe('Every coin value is a positive integer, and the values are all distinct: no duplicates.');
    expect(rule('coin-change', 'what are the limits on the input')).toBe('There are at most 12 coin values, each at most 10,000, and the amount is at most 20,000.');
  });
});

describe('m6: parseBrain strips a leading "Good question." from a brain line', () => {
  const m = moment('dp-explained');
  it.each(['Good question. Would you go top down or bottom up?', "That's a good question! Would you go top down or bottom up?", 'Great question, would you go top down or bottom up?'])('%s', (say) => {
    const verdict = parseBrain(json({ answers: false, approach: 'none', time: '', space: '', say, intent: 'none' }), m.input);
    expect(verdict.act).toBe('reply');
    expect(verdict.say).toBe('Would you go top down or bottom up?');
  });

  it('the cloud output (with `act`) too', () => {
    const verdict = parseBrain(json({ kind: 'question', act: 'reply', say: 'Good question. Would you go top down or bottom up?', intent: 'none' }), m.input);
    expect(verdict.act).toBe('reply');
    expect(verdict.say).toBe('Would you go top down or bottom up?');
  });
});

// Review of wave 7 (M-a, m-a, m-b): a reuse answer must be about reusing the item the candidate named.
describe('M3 review: the reuse fact has to be about the item the question names', () => {
  const SAME_TIME = 'You can take several courses at the same time';
  const PAIR = 'The same pair can be listed more than once. It is still just one requirement.';

  it('course schedule: "same time" is not a fact about taking a course again', () => {
    expect(rule('course-schedule', 'can courses repeat')).not.toContain(SAME_TIME);
    expect(rule('course-schedule', 'is the number of courses unlimited')).not.toContain(SAME_TIME);
    expect(rule('course-schedule', 'can I take the same course twice')).toContain(PAIR);
  });

  it('"unlimited" after a size word asks about size, not about supply', () => {
    expect(rule('coin-change', 'is the coin value unlimited')).not.toBe(UNLIMITED);
    expect(rule('coin-change', 'is the number of coins unlimited')).not.toBe(UNLIMITED);
    expect(rule('coin-change', 'do I have unlimited coins')).toBe(UNLIMITED);
    expect(rule('coin-change', 'is there an infinite number of each coin')).toBe(UNLIMITED);
  });

  it('a question about the code\'s own list is not answered as the input supply', () => {
    expect(rule('coin-change', 'can I use the coins list again in the loop')).not.toBe(UNLIMITED);
  });
});
