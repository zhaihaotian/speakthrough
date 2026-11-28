// The English tasks: polishEnglish and refineTurn (Gemini Nano), howToSay (cloud Gemini). The model
// decides; parse only checks its answer and shows nothing when the answer is not usable.

import { describe, expect, it } from 'vitest';
import { BadOutputError } from '../json';
import { json } from '../testing';
import { howToSay } from './howToSay';
import { polishEnglish, tipProblem } from './polishEnglish';
import { refineTurn } from './refineTurn';

describe('polishEnglish', () => {
  const NOTHING = { said: null, better: null, why: null };
  const said = 'I will use a set to remember the chars I already see.';

  it('parse: "said" is always an exact piece of the utterance', () => {
    const out = polishEnglish.parse(json({ improve: true, said: 'the chars i already see', better: "the characters I've already seen", why: 'verb tense' }), { utterance: said });
    expect(out).toEqual({ said: 'the chars I already see', better: "the characters I've already seen", why: 'verb tense' });
    expect(said).toContain(out.said);
    // The model tidied the punctuation; we map it back onto the original words.
    const tidy = polishEnglish.parse(json({ improve: true, said: 'chars, I already see', better: "characters I've already seen", why: '' }), { utterance: said });
    expect(tidy).toEqual({ said: 'chars I already see', better: "characters I've already seen", why: null });
  });

  it('parse: nothing when it is fine, invented, unchanged or about accent', () => {
    const plain = 'I will use a set to remember the chars I have seen so far.';
    expect(polishEnglish.parse(json({ improve: false, said: '', better: '', why: '' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'memorise the letters', better: 'remember the characters', why: 'word choice' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'I have seen', better: 'I have seen.', why: 'x' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'chars', better: 'pronounce it as "cars"', why: 'pronunciation' }), { utterance: plain })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'chars', better: 'characters', why: 'your accent' }), { utterance: plain })).toEqual({ said: 'chars', better: 'characters', why: null });
  });

  it('parse: when the model sees nothing to improve, code writes no tip of its own', () => {
    expect(polishEnglish.parse(json({ improve: false, said: '', better: '', why: '' }), { utterance: said })).toEqual(NOTHING);
    expect(polishEnglish.parse(json({ improve: true, said: 'I already see', better: 'I already see.', why: 'x' }), { utterance: said })).toEqual(NOTHING);
  });

  it('tipProblem: quotes, digits for number words and dropped small words are not a tip', () => {
    const traced = 'Let me trace it with the example, at the second b the left pointer moves to two.';
    // Seen with real Gemini Nano: only quotes, a comma and "2" for "two" changed.
    expect(tipProblem(traced, 'the second b the left pointer moves to two', "the second 'b', the left pointer moves to 2")).not.toBeNull();
    expect(tipProblem(traced, 'moves to two', 'moves to "two"')).not.toBeNull();
    expect(tipProblem('so I put it in set and check', 'put it in set', 'put it in a set')).not.toBeNull();
    expect(tipProblem('if the number is more bigger than the max I update it', 'more bigger than', 'bigger than')).toBeNull();
  });

  it('parse: throws on output that is not an answer at all', () => {
    expect(() => polishEnglish.parse('Looks fine to me!', { utterance: said })).toThrow(BadOutputError);
    expect(() => polishEnglish.parse(json({ verdict: 'ok' }), { utterance: said })).toThrow(BadOutputError);
  });
});

describe('howToSay', () => {
  const input = { zh: '左边界只能往右移，不能往回跳', recent: [], problemTitle: 'Longest Substring Without Repeating Characters', vocabulary: ['sliding window', 'left pointer'] };

  it('buildPrompt: the heard Chinese, the problem and its vocabulary; no translation', () => {
    const prompt = howToSay.buildPrompt(input);
    expect(prompt).toContain('Problem: Longest Substring Without Repeating Characters');
    expect(prompt).toContain('Vocabulary: sliding window, left pointer');
    expect(prompt.endsWith('"左边界只能往右移，不能往回跳" ->')).toBe(true);
  });

  it('parse: one line to say plus at most two different alternatives', () => {
    const out = howToSay.parse(json({ say: 'The left edge only moves forward. It never jumps back.', alts: ['Or: Left never moves backwards.', 'The left edge only moves forward. It never jumps back.', '', 'Left only goes right.', 'One more.'] }), input);
    expect(out).toEqual({ say: 'The left edge only moves forward. It never jumps back.', alts: ['Left never moves backwards.', 'Left only goes right.'] });
    expect(howToSay.parse(json({ say: 'Left only moves forward.' }), input)).toEqual({ say: 'Left only moves forward.', alts: [] });
    expect(() => howToSay.parse(json({ say: '', alts: ['x'] }), input)).toThrow(BadOutputError);
  });

  it('parse: `meant` is kept only when it is Chinese text', () => {
    expect(howToSay.parse(json({ meant: '左边界只能往右移', say: 'The left edge only moves right.', alts: [] }), input)).toMatchObject({ meant: '左边界只能往右移' });
    expect(howToSay.parse(json({ meant: 'the left edge', say: 'The left edge only moves right.', alts: [] }), input)).not.toHaveProperty('meant');
  });
});

describe('howToSay: a question for a word', () => {
  it('asks for the term itself when the candidate asks how to say something (a translation of the question was shown before)', () => {
    expect(howToSay.system).toMatch(/用英语怎么说/);
    expect(howToSay.system).toMatch(/not a translation of their question/);
  });
});

describe('refineTurn', () => {
  it('parse: the fixed text; an empty one is not an answer', () => {
    expect(refineTurn.parse(json({ text: 'I will use a hash map for the window' }), { text: 'I will use a hash mat for the window', vocabulary: [], problemTitle: 'T', statement: 'S.' })).toEqual({ text: 'I will use a hash map for the window' });
    expect(() => refineTurn.parse(json({ text: '' }), { text: 'x', vocabulary: [], problemTitle: 'T', statement: 'S.' })).toThrow(BadOutputError);
  });

  it('buildPrompt: the problem\'s opening, the vocabulary and the heard words', () => {
    const prompt = refineTurn.buildPrompt({
      text: 'I will use a hash mat', vocabulary: ['hash map'], problemTitle: 'Container With Most Water',
      statement: 'You are given a list of integers `heights`. Vertical line `i` stands at position `i`. Pick two lines.',
    });
    expect(prompt).toBe('Problem: Container With Most Water. You are given a list of integers heights. Vertical line i stands at position i.\n\nVocabulary: hash map\n\nHeard: "I will use a hash mat"');
  });

  it('the prompt gives no example words the model could copy into a turn', () => {
    expect(refineTurn.system).not.toMatch(/"[^"]*" ->|coins|hash/);
  });
});
