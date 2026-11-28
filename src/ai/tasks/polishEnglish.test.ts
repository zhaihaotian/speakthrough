// polishEnglish tips that only contract or expand words ("I am" → "I'm") teach nothing: seen with
// real Gemini Nano on 2026-11-28 on a sentence that was fine, and the prompt rules did not stop it.

import { describe, expect, it } from 'vitest';
import { json } from '../testing';
import { polishEnglish, tipProblem } from './polishEnglish';

describe('tipProblem: contractions', () => {
  it.each([
    ['okay I think I am done with the code', 'I am done', "I'm done"],
    ['so we do not need extra space here', 'we do not need extra space', "we don't need extra space"],
    ['I think it is sorted already right', 'it is sorted already', "it's sorted already"],
    ["I think it's sorted already right", "it's sorted already", 'it is sorted already'],
    ['so here we can not use a set', 'we can not use a set', "we can't use a set"],
    ['so here we cannot use a set', 'we cannot use a set', "we can't use a set"],
    ["so here we can't use a set", "we can't use a set", 'we cannot use a set'],
    ['okay now we are done with it', 'we are done with it', "we're done with it"],
    ["okay now we're done with it", "we're done with it", 'we are done with it'],
    ['okay let us start with the loop', 'let us start with the loop', "let's start with the loop"],
    ["okay let's start with the loop", "let's start with the loop", 'let us start with the loop'],
    ['and that is the base case for it', 'that is the base case', "that's the base case"],
    ['then there is one more case', 'there is one more case', "there's one more case"],
    ['so what is the time limit here', 'what is the time limit', "what's the time limit"],
    ['I have seen this one before', 'I have seen this one', "I've seen this one"],
    ['then we will check the left side', 'we will check the left side', "we'll check the left side"],
    ['the list does not have duplicates', 'does not have duplicates', "doesn't have duplicates"],
    ["so it's not sorted yet", "it's not sorted", "it isn't sorted"],
  ])('%s: "%s" → "%s" only contracts or expands', (utterance, quote, better) => {
    expect(tipProblem(utterance, quote, better)).not.toBeNull();
  });

  it('a two-way contraction is either reading: "it\'s" is "it is" or "it has", "I\'d" is "I would" or "I had"', () => {
    expect(tipProblem('I think it has been slow so far', 'it has been slow', "it's been slow")).not.toBeNull();
    expect(tipProblem("I think he's finished the loop", "he's finished the loop", 'he has finished the loop')).not.toBeNull();
    expect(tipProblem('I would like to start with brute force', 'I would like to start', "I'd like to start")).not.toBeNull();
    expect(tipProblem('I had seen this pattern before', 'I had seen this pattern', "I'd seen this pattern")).not.toBeNull();
  });

  it('the curly apostrophe is the same as the straight one', () => {
    expect(tipProblem('okay I think I am done with the code', 'I am done', 'I’m done')).not.toBeNull();
    expect(tipProblem('so we don’t need extra space here', 'we don’t need extra space', 'we do not need extra space')).not.toBeNull();
  });

  it('a possessive is never read as "is"', () => {
    expect(tipProblem('then I check the array is length first', 'the array is length', "the array's length")).toBeNull();
    expect(tipProblem('so I take John is code and run it', 'John is code', "John's code")).toBeNull();
  });

  it('a tip that contracts and also fixes a real mistake survives', () => {
    expect(tipProblem('sorry I am not understand the question', 'I am not understand', "I don't understand")).toBeNull();
    expect(tipProblem('so we are not need extra space here', 'we are not need extra space', "we don't need extra space")).toBeNull();
    expect(tipProblem('yesterday I already solve it at home', 'I already solve it', "I've already solved it")).toBeNull();
    expect(tipProblem('if I would have known the limits', 'if I would have known', "if I'd known")).toBeNull();
  });

  it('parse shows nothing for the tip seen on the device', () => {
    const out = polishEnglish.parse(json({ improve: true, said: 'I am done', better: "I'm done", why: 'more natural' }), { utterance: 'okay I think I am done with the code' });
    expect(out).toEqual({ said: null, better: null, why: null });
  });
});
