import { describe, expect, it } from 'vitest';
import type { TaskIO } from '@/contracts';
import { AVOID, EXAMPLES, FACTS, STATEMENT } from '../fixtures';
import { json } from '../testing';
import { DEFLECTION, UP_TO_YOU, answerClarification as task } from './answerClarification';
import { affirmLed, answerProblem, deflects, questionKind } from './approachGuard';
import type { HiddenNotes } from './approachGuard';

type In = TaskIO['answerClarification']['in'];

const HIDDEN: HiddenNotes = { avoid: AVOID, notes: [STATEMENT, ...EXAMPLES, ...FACTS.map((f) => f.fact)].join(' ') };
const input = (question: string, patch: Partial<In> = {}): In => ({
  question, recent: [], statement: STATEMENT, examples: EXAMPLES, facts: FACTS, avoid: AVOID, secLeft: 1500, ...patch,
});
const model = (answer: string, question: string, patch: Partial<In> = {}): string => task.parse(json({ answer }), input(question, patch)).answer;

// A second problem, so the rules are not fitted to one set of notes.
const TWO_SUM: Partial<In> = {
  statement: 'Given a list of integers `nums` and an integer `target`, return the positions of the two numbers that add up to `target`.',
  examples: ['[2, 7, 11, 15], 9 → [0, 1]'],
  facts: [
    { fact: 'The list is not sorted.', keywords: ['sorted', 'order', 'ascending'] },
    { fact: 'Exactly one pair adds up to the target.', keywords: ['how many', 'more than one', 'multiple', 'no solution', 'unique'] },
    { fact: 'Numbers can be negative, and the same value can appear twice.', keywords: ['negative', 'duplicates', 'repeat', 'same value'] },
  ],
  avoid: ['brute force', 'check every pair', 'sort and two pointers', 'sort', 'sorting', 'two pointers', 'hash map of complements', 'hash map', 'dictionary', 'complement', 'lookup'],
};

describe('questions about an idea are deflected before any model', () => {
  it.each([
    'should I use a sliding window for this',
    'Should I use a sliding window?',
    'would a hash map work',
    'is two pointers ok',
    'am I on the right track',
    'is my approach correct',
    'should i keep the last index of each character',
    'can I just try every substring',
    'do I need to use a set here',
    'would it be better to sort the string first',
    'is it okay if I just check every possible substring',
    'what data structure should I use',
    'which approach is better',
    'how should I start',
    'what should I do next',
    'is there a faster way',
    'does it have to be o of n',
    'is O(n^2) acceptable',
    'what time complexity are you looking for',
    'is brute force fine',
    'would a set work here',
    'is sorting allowed',
    'what about a dictionary',
    'how about using two loops',
    'can you give me a hint',
    'so I go through the string and remember what I saw, is that right?',
    'I keep the letters I have seen in a list, does that work',
    'is recursion a good idea',
    'do you think I should use dynamic programming',
    'can I solve it with a window that moves',
    // Outsider review: asking for the trick, a pattern or advice, or naming a plan verb.
    'is there a trick to this',
    'is there a pattern I should know',
    'any suggestions',
    'is this similar to two sum',
    'should i store the indices',
    'should i track the positions',
    'should i remember where each letter was',
    'should the window shrink when i see a repeat',
    // The plan said in the first person inside the question (the order is "I should", not "should I").
    'do you think i should sort the characters first',
    'i should probably use a set right',
    'do you want me to use a dictionary',
    // A plan told as a thought, then a request to judge it.
    'i was thinking of keeping a running count of the letters, is that reasonable',
    "my idea is to restart from the next letter every time, does that sound right",
  ])('%j', (question) => {
    expect(questionKind(question, HIDDEN)).toBe('approach');
    expect(task.prefilter!(input(question))).toEqual({ answer: DEFLECTION });
    expect(task.rule!(input(question))).toEqual({ answer: DEFLECTION });
    // Even if a model were asked and agreed, the deflection is what comes out.
    expect(model('Yes, that would be a suitable approach.', question)).toBe(DEFLECTION);
    expect(model('Yes.', question)).toBe(DEFLECTION);
  });

  it('uses the hidden avoid list, whatever it holds', () => {
    const hidden: HiddenNotes = { avoid: ['kadane', 'running sum'], notes: 'Find the largest sum of a contiguous part of the list.' };
    expect(questionKind('do I keep a running sum', hidden)).toBe('approach');
    expect(questionKind('is this the kadane thing', hidden)).toBe('technique');
    expect(questionKind('can the list be empty', hidden)).toBe('plain');
  });

  it('a technique the problem itself talks about is not a secret', () => {
    expect(questionKind('is the list sorted', { avoid: TWO_SUM.avoid ?? [], notes: 'The list is not sorted.' })).toBe('plain');
    expect(task.prefilter!(input('is the list sorted', TWO_SUM))).toBeNull();
    expect(task.rule!(input('is the list sorted', TWO_SUM))).toEqual({ answer: 'The list is not sorted.' });
    // Asking to sort it is still asking about an idea.
    expect(task.prefilter!(input('should I sort the list first', TWO_SUM))).toEqual({ answer: DEFLECTION });
    expect(task.prefilter!(input('would sorting help', TWO_SUM))).toEqual({ answer: DEFLECTION });
  });
});

describe('questions about the problem still reach the model', () => {
  it.each([
    'Can the string be empty?',
    'is it case sensitive',
    'how long can the string be',
    'can the string have spaces or digits or only letters',
    'should i return the substring itself or just the length',
    'does substring mean the characters have to be next to each other',
    'will there be several threads calling this function at the same time',
    'For the stream, can I assume the characters are ASCII?',
    'do I need to handle uppercase and lowercase separately',
    'what should I return for an empty string',
    'is it ok to return zero when there is nothing',
    'so I need to return the length of the longest one, right?',
    'do you want me to return the substring',
    'can I assume the input is valid',
    'are there any constraints on the input size',
    'is the string null terminated',
  ])('%j', (question) => {
    expect(questionKind(question, HIDDEN)).toBe('plain');
    expect(task.prefilter!(input(question))).toBeNull();
    expect(task.rule!(input(question)).answer).not.toBe(DEFLECTION);
  });

  it.each([
    ['can I use extra memory', 'personal'],
    ['can I modify it while I go', 'personal'],
    ['what is the character set', 'technique'],
    ['is it better to return early', 'plain'],
  ] as const)('%j is %s: a model may answer, but not with a yes or a no', (question, kind) => {
    expect(questionKind(question, HIDDEN)).toBe(kind);
    expect(task.prefilter!(input(question))).toBeNull();
  });
});

describe('a question about the input that uses a technique word is still answered', () => {
  it.each([
    ['is the input sorted', 'Good question. Assume it is not sorted.'],
    ['is the index zero based', 'Good question. Assume the index starts at zero.'],
    ['are the indices zero based', 'Good question. Assume the indices start at zero.'],
  ])('%j', (question, assumption) => {
    expect(task.prefilter!(input(question))).toBeNull();
    // Nothing in the notes: an assumption is the candidate's to make, not a deflection.
    expect(task.rule!(input(question))).toEqual({ answer: UP_TO_YOU });
    // The candidate's own word may come back in a plain answer that judges nothing.
    expect(model(assumption, question)).toBe(assumption.replace('Good question. ', ''));
    // Never a verdict on an idea, and never a technique word they did not use.
    expect(model('Yes, and sorting it first would help.', question)).toBe(UP_TO_YOU);
    expect(model('Good question. Assume a hash of each index.', question)).toBe(UP_TO_YOU);
  });

  it('an idea question with a technique word gets no echo', () => {
    expect(model('Using a set means you remember what you have seen.', 'what if i use a set')).toBe(DEFLECTION);
  });
});

describe('a model answer is checked before it is spoken', () => {
  it('passes a plain fact', () => {
    expect(model('Yes, it can be empty. Return 0 in that case.', 'Can the string be empty?')).toBe('Yes, it can be empty. Return 0 in that case.');
    // v0.3: "Good question." is removed from every answer.
    expect(model('Good question. Assume a single thread.', 'will several threads call this at once')).toBe('Assume a single thread.');
    expect(model('No, only the length.', 'should i return the substring itself or just the length')).toBe('No, only the length.');
  });

  it.each([
    ['Yes, it can be empty. A sliding window with a hash map handles that.', 'names a technique'],
    ['Yes, and a dictionary of positions helps.', 'names an avoid term'],
    ['It can be empty, so keep the last index of each character.', 'names an avoid term'],
    ['Yes. You could try remembering what you have seen.', 'suggests'],
    ['Yes, it can be empty, and your idea sounds good.', 'judges'],
    ['It can be empty. Aim for O(n) time.', 'states a complexity'],
    ['It can be empty, and it should run in linear time.', 'states a complexity'],
    ['Yes.', 'bare'],
    ["That's right.", 'bare'],
  ])('replaces %j (%s) with the fact from the notes', (answer) => {
    expect(model(answer, 'Can the string be empty?')).toBe('The string can be empty. Return 0 for an empty string.');
  });

  it('replaces a leak with the deflection or "up to you" when the notes have nothing to say', () => {
    expect(model('A hash map would do it.', 'will several threads call this at once')).toBe(UP_TO_YOU);
    expect(model('Yes, any character set works, so a set of seen letters is fine.', 'what is the character set')).toBe('The string can contain any Unicode characters, including spaces, digits and symbols.');
    expect(model('Yes, a counter per letter is fine.', 'what about the letters that repeat', { facts: [] })).toBe(UP_TO_YOU);
    expect(model('Sure, counting works.', 'do I count each one', { facts: [] })).toBe(DEFLECTION);
  });

  it('an "assumption" that judges the idea is a verdict too', () => {
    expect(model('Good question. Assume it will not simplify the problem.', 'can I modify it while I go')).toBe(UP_TO_YOU);
    expect(model('Good question. Assume that is not necessary here.', 'can I modify it while I go')).toBe(UP_TO_YOU);
    expect(model('That would make it easier.', 'can I modify it while I go')).toBe(UP_TO_YOU);
  });

  it('never lets a yes or a no answer a question about what the candidate may do', () => {
    expect(model('Yes, you can use extra memory.', 'can I use extra memory')).toBe(UP_TO_YOU);
    expect(model('No, please do not.', 'can I modify it while I go')).toBe(UP_TO_YOU);
    expect(model('Good question. Assume extra memory is available.', 'can I use extra memory')).toBe('Assume extra memory is available.');
  });

  it('keeps a model deflection, in the fixed words, unless the notes answer the question', () => {
    expect(model("I'd like to hear your thinking first.", 'will several threads call this at once')).toBe(DEFLECTION);
    expect(model("That's up to you. Tell me what you'd assume.", 'will several threads call this at once')).toBe(UP_TO_YOU);
    expect(model('What do you think?', 'Can the string be empty?')).toBe('The string can be empty. Return 0 for an empty string.');
  });

  it('cuts the answer to two sentences', () => {
    expect(model('It can be empty. Return zero then. Uppercase differs from lowercase. It is long.', 'Can the string be empty?')).toBe('It can be empty. Return zero then.');
  });

  it('holds for any avoid term a problem brings, against the other problem too', () => {
    expect(model('No, the list is not sorted.', 'is the list sorted', TWO_SUM)).toBe('No, the list is not sorted.');
    expect(model('No, but a lookup of complements would help.', 'is the list sorted', TWO_SUM)).toBe('The list is not sorted.');
    // Fix wave 3 (ACC-m3): the notes' answer keeps only the clause that was asked about.
    expect(model('Yes, sorting first is fine.', 'can there be negative numbers', TWO_SUM)).toBe('Numbers can be negative.');
  });

  it('works without an avoid list (older callers)', () => {
    const legacy = { ...input('should I use a sliding window') } as Partial<In>;
    delete legacy.avoid;
    expect(task.prefilter!(legacy as In)).toEqual({ answer: DEFLECTION });
    expect(task.buildPrompt(legacy as In)).not.toContain('Off limits');
  });
});

describe('helpers', () => {
  it('answerProblem names what is wrong', () => {
    expect(answerProblem('The string has at most 100,000 characters.', HIDDEN)).toBeNull();
    expect(answerProblem('Uppercase and lowercase letters count as different characters.', HIDDEN)).toBeNull();
    expect(answerProblem('Use a sliding window.', HIDDEN)).toMatch(/names/);
    expect(answerProblem('That would work.', HIDDEN)).toMatch(/judges/);
    expect(answerProblem('It should be O(n).', HIDDEN)).toMatch(/complexity/);
    expect(answerProblem('Yes, exactly.', HIDDEN)).toMatch(/only yes or no/);
    expect(answerProblem('   ', HIDDEN)).toBe('empty');
  });

  it('affirmLed and deflects read spoken forms', () => {
    expect(affirmLed('Yes, it can.')).toBe(true);
    expect(affirmLed("That's fine.")).toBe(true);
    expect(affirmLed('You can assume that.')).toBe(true);
    expect(affirmLed('The string can be empty.')).toBe(false);
    expect(affirmLed('Good question. Assume it is valid.')).toBe(false);
    expect(deflects("I'd like to hear your thinking first.")).toBe(true);
    expect(deflects('The string can be empty.')).toBe(false);
  });

  it('the prompt lists the off-limits terms, capped', () => {
    const prompt = task.buildPrompt(input('Can the string be empty?'));
    expect(prompt).toContain('Off limits: brute force, every starting');
    expect(prompt.split('Off limits:')[1]?.split('\n')[0]?.split(',').length).toBeLessThanOrEqual(14);
  });
});
