import { describe, expect, it } from 'vitest';
import type { PendingAsk, TaskIO, UtteranceCategory } from '@/contracts';
import { BadOutputError } from '../json';
import { EDGE_CASES } from '../fixtures';
import { json } from '../testing';
import { classifyUtterance as task } from './classifyUtterance';

type In = TaskIO['classifyUtterance']['in'];

const input = (utterance: string, patch: Partial<In> = {}): In => ({ utterance, recent: [], pending: null, coding: false, edgeCases: EDGE_CASES, ...patch });
const rule = (utterance: string, patch: Partial<In> = {}) => task.rule!(input(utterance, patch));
const reply = (category: UtteranceCategory, also: UtteranceCategory[] = [], edgeIds: string[] = []): string => json({ category, also, edgeIds });

describe('prefilter: the certain cases skip the model', () => {
  it.each<[string, UtteranceCategory]>([
    ["I think I'm done.", 'done'],
    ["I'll only move left forward, never back. I'm done.", 'done'],
    ['Sorry, could you say that more slowly?', 'slower'],
    ['Could you repeat that?', 'repeat'],
    ['how much time do we have left', 'timeAsk'],
    ['How do you say this in English?', 'howToSay'],
  ])('%s → %s', (utterance, category) => {
    expect(task.prefilter!(input(utterance))?.category).toBe(category);
  });

  it('"I\'m done" after "any questions for me?" is an answer, not finished code', () => {
    expect(task.prefilter!(input("No, I'm done.", { pending: 'questions' }))).toBeNull();
    expect(task.rule!(input("No, I'm done.", { pending: 'questions' }))).toMatchObject({ category: 'answer', also: [] });
    expect(task.prefilter!(input("I think I'm done.", { pending: 'walkthrough' }))?.category).toBe('done');
  });

  it('"more slowly" wins over "repeat" when both are asked', () => {
    expect(task.prefilter!(input('could you repeat that more slowly'))?.category).toBe('slower');
  });

  it('still reports the complexity and the edge case in a "done" utterance', () => {
    expect(task.prefilter!(input("Okay, I think this version is O(n), because we only go one time. I'm done.", { coding: true }))).toEqual({
      category: 'done', also: ['complexity'], time: 'O(n)', space: null, edgeIds: [],
    });
    expect(task.prefilter!(input('it works for abba now. I\'m done.'))?.edgeIds).toEqual(['left-backwards']);
  });

  it.each([
    'Hmm… what if every character is the same?', 'I will use a hash map to remember the place of every char.',
    'when I see a repeat I move the left edge', 'the brute force would be slower', "I'm almost done", 'how much time would the brute force take',
    'okay that should be it',
  ])('leaves %j to the model', (utterance) => {
    expect(task.prefilter!(input(utterance))).toBeNull();
  });
});

describe('prefilter: the wave-2 misses of real Gemini Nano', () => {
  it.each([
    'should i return the substring or only the length',
    'does the string only have lowercase letters',
    'can we assume the input is ascii',
    'okay so are uppercase letters different from lowercase',
    'one more question is the string guaranteed to be short',
    'Should I use a sliding window here?',
  ])('a question without its question mark is a question: %j', (utterance) => {
    expect(task.prefilter!(input(utterance))?.category).toBe('question');
  });

  it.each([
    'Can I start coding now?',
    'hmm should i use a set here',
    'what is wrong here',
    'how long would the brute force take',
    "I'll use a set. Does that make sense?",
  ])('leaves %j to the model: a request, self-talk or an idea first', (utterance) => {
    expect(task.prefilter!(input(utterance))?.category).not.toBe('question');
  });

  it('a short complexity claim is a complexity, and under a pending question an answer', () => {
    expect(task.prefilter!(input('so this one runs in o of n log n time i think'))).toMatchObject({ category: 'complexity', time: 'O(n log n)' });
    expect(task.prefilter!(input('so this one runs in o of n log n time i think', { pending: 'timeComplexity' }))).toMatchObject({ category: 'answer', time: 'O(n log n)' });
    // While an idea is asked for, a claim alone is not ours to label.
    expect(task.prefilter!(input('it is o of n', { pending: 'optimize' }))).toBeNull();
  });

  it('an explicit hint request is "stuck" without a model', () => {
    expect(task.prefilter!(input('could you give me a small hint'))?.category).toBe('stuck');
  });

  it('a restated problem is thinking, not an idea to react to, whatever the model says', () => {
    const restated = 'Okay, so I need the longest stretch of the string where no character shows up twice';
    expect(task.parse(reply('approach'), input(restated)).category).toBe('thinking');
    expect(task.parse(reply('approach'), input('so we are given a string and want the longest part with no repeat')).category).toBe('thinking');
    // An idea said in the same breath still counts.
    expect(task.parse(reply('approach'), input('so I need the longest part, and I will use a sliding window for it')).category).toBe('approach');
  });

  it('a self-assessment is the answer to "how do you think it went?"', () => {
    for (const category of ['thinking', 'unsure', 'approach'] as const) {
      expect(task.parse(reply(category), input('not bad I think but I forgot to test the empty string', { pending: 'selfAssess', coding: true })).category).toBe('answer');
    }
  });
});

describe('rule: the lines of the two scripted sessions', () => {
  it.each<[string, Partial<In>, UtteranceCategory]>([
    ['Okay, so I need the longest stretch of the string where no character shows up twice…', {}, 'thinking'],
    ['Can the string be empty? And is it case-sensitive?', {}, 'question'],
    ['Hmm… what if every character is the same?', {}, 'unsure'],
    ["I think a sliding window works. I keep the last index where each character appeared, and when I see a repeat, I move the left edge past it. That's O(n) time and O(k) space.", {}, 'approach'],
    ['I will use a hash map to remember the place of every char.', { coding: true }, 'thinking'],
    ['The left edge only moves forward, it never jumps back. Like in "abba".', { coding: true }, 'edgeCase'],
    ['Let me trace "abba". At the second b, left moves to 2. At the last a, its last index is 0, which is before left, so left stays. Best is 2. Good.', { coding: true }, 'tracing'],
    ["I think I'm done.", { coding: true }, 'done'],
    ["I'd keep a count for each character instead of the last index, and move the left edge while any count is above two. Still O(n).", { pending: 'followUp' }, 'answer'],
    ['I think it went well. I explained my idea before coding and checked the tricky case.', { pending: 'selfAssess' }, 'answer'],
    ["The simplest way is to try every starting point and extend it until a character repeats. That's O(n²).", {}, 'approach'],
    ['Probably. Let me code the brute force first, then improve it.', { pending: 'optimize' }, 'startCoding'],
    ['I will use a set to remember the chars I already see.', { coding: true }, 'thinking'],
    ['As soon as I hit a repeated character, I stop extending to the right.', { coding: true }, 'thinking'],
    ['Let me run the examples. Both pass, and the empty string gives 0.', { coding: true }, 'thinking'],
    ["I'm not sure how to move the left side when I see a repeat.", { coding: true, pending: 'checkIn' }, 'answer'],
    ['Sorry, could you say that more slowly?', { coding: true }, 'slower'],
    ["Okay, I think this version is O(n), because we only go one time. I'm done.", { coding: true }, 'done'],
    ['At the second b, left jumps to 2. Then at the last a, left jumps back to 1. Oh, left moved backwards. It returns 3, but the answer is 2.', { coding: true, pending: 'failingInput' }, 'answer'],
    ["I'll only move left forward, never back. I'm done.", { coding: true }, 'done'],
    ['O(k) for the map, where k is the number of distinct characters.', { pending: 'spaceComplexity' }, 'answer'],
    ['For the stream, can I assume the characters are ASCII?', { pending: 'followUp' }, 'question'],
    ['I got there in the end, but I needed one hint, and I missed "abba" at first.', { pending: 'selfAssess' }, 'answer'],
  ])('%s', (utterance, patch, category) => {
    expect(rule(utterance, patch).category).toBe(category);
  });

  it('fills complexity, edge ids and the extra categories', () => {
    expect(rule("I think a sliding window works. I keep the last index where each character appeared. That's O(n) time and O(k) space.")).toEqual({
      category: 'approach', also: ['complexity'], time: 'O(n)', space: 'O(k)', edgeIds: [],
    });
    expect(rule('Can the string be empty? And is it case-sensitive?').edgeIds).toEqual(['empty']);
    expect(rule('Hmm… what if every character is the same?').edgeIds).toEqual(['all-same']);
    expect(rule('The left edge only moves forward, it never jumps back. Like in "abba".', { coding: true }).edgeIds).toEqual(['left-backwards']);
    expect(rule('O(k) for the map, where k is the number of distinct characters.', { pending: 'spaceComplexity' })).toMatchObject({ also: ['complexity'], time: null, space: 'O(k)' });
    expect(rule("I'm not sure how to move the left side when I see a repeat.", { pending: 'checkIn' }).also).toEqual(['stuck']);
    expect(rule('At the second b, left jumps to 2. It returns 3, but the answer is 2.', { pending: 'failingInput' }).also).toEqual(['tracing']);
    expect(rule('Probably. Let me code the brute force first, then improve it.', { pending: 'optimize' }).also).toEqual(['approach']);
  });

  it('a request for a moment is not a question to answer', () => {
    expect(rule('can you give me a moment', { coding: true }).category).toBe('thinking');
    expect(rule('hold on, one second', { pending: 'followUp' }).category).toBe('thinking');
  });

  it('never returns "answer" when the interviewer is not waiting for anything', () => {
    for (const u of ['yes', 'I think it is fine', 'O(n)', 'the left one', '']) expect(rule(u).category).not.toBe('answer');
  });

  it('is total: odd input does not throw', () => {
    for (const u of ['', '   ', '???', '😀😀', 'a'.repeat(20_000), '((((', 'O(', 'o of']) {
      expect(() => rule(u, { edgeCases: [] })).not.toThrow();
      expect(() => rule(u, { pending: 'complexity', coding: true })).not.toThrow();
    }
  });
});

describe('parse', () => {
  const said = input('so the window keeps growing while the letters are new');

  it.each([
    ['bare JSON', reply('thinking')],
    ['a code fence', `\`\`\`json\n${reply('thinking')}\n\`\`\``],
    ['leading text', `Here is the label: ${reply('thinking')}`],
    ['capitalised enum', '{"category":"Thinking","also":[],"edgeIds":[]}'],
    ['missing optional arrays', '{"category":"thinking"}'],
  ])('reads %s', (_label, raw) => {
    expect(task.parse(raw, said)).toEqual({ category: 'thinking', also: [], time: null, space: null, edgeIds: [] });
  });

  it.each([['a bad enum', '{"category":"pondering","also":[]}'], ['no JSON', 'thinking'], ['an array', '["thinking"]'], ['an empty reply', '']])('throws on %s', (_label, raw) => {
    expect(() => task.parse(raw, said)).toThrow(BadOutputError);
  });

  it('drops unknown entries of "also" and never repeats the category there', () => {
    expect(task.parse(json({ category: 'approach', also: ['approach', 'nonsense', 'edgeCase', 7], edgeIds: [] }), said).also).toEqual(['edgeCase']);
  });

  it('computes big-O itself instead of trusting the model', () => {
    const out = task.parse(json({ category: 'approach', also: [], edgeIds: [], time: 'O(1)', space: 'O(1)' }), input('I sort it first so that is O of n log n time'));
    expect(out).toMatchObject({ category: 'approach', also: ['complexity'], time: 'O(n log n)', space: null });
  });

  it('downgrades a "question" that is not phrased as one to "unsure" (the measured Nano failure)', () => {
    expect(task.parse(reply('question'), said).category).toBe('unsure');
    expect(task.parse(reply('question'), input('Hmm… what if every character is the same?')).category).toBe('unsure');
    expect(task.parse(reply('question'), input('Can the string be empty?')).category).toBe('question');
  });

  it('shows the chip instead of ignoring a direct question the model called thinking', () => {
    expect(task.parse(reply('thinking'), input('should I return the substring or only the length')).category).toBe('unsure');
    expect(task.parse(reply('thinking'), said).category).toBe('thinking');
  });

  it('does not accept "answer" when nothing was asked', () => {
    expect(task.parse(reply('answer'), said).category).toBe('thinking');
    expect(task.parse(reply('answer'), input('it is linear', { pending: 'timeComplexity' })).category).toBe('answer');
  });

  it('does not let the model act on nothing: "done", "stuck", "repeat" need a word that supports them', () => {
    for (const category of ['done', 'stuck', 'repeat', 'slower', 'timeAsk', 'howToSay', 'startCoding'] as const) {
      expect(task.parse(reply(category), said).category, category).toBe('thinking');
      expect(task.parse(reply('thinking', [category]), said).also, category).toEqual([]);
    }
    expect(task.parse(reply('done'), input('okay that should be everything', { coding: true })).category).toBe('done');
    expect(task.parse(reply('stuck'), input('I really do not know where to go from here')).category).toBe('stuck');
    expect(task.parse(reply('startCoding'), input('is it fine if I begin typing')).category).toBe('startCoding');
  });

  it('accepts an edge id from the model only when the utterance backs it up', () => {
    // Nothing in the utterance points at these, so the model's word alone is not enough.
    expect(task.parse(reply('thinking', [], ['single', 'all-unique', 'made-up']), said).edgeIds).toEqual([]);
    // "character" is in several edge cases, so it supports none of them.
    expect(task.parse(reply('thinking', [], ['all-same', 'single']), input('I keep the last index of each character')).edgeIds).toEqual([]);
    // Keywords catch "abba"; the model adds "all-same" and only that edge case is about "same".
    expect(task.parse(reply('edgeCase', [], ['all-same']), input('with abba, or when the letters are the same ones')).edgeIds).toEqual(['left-backwards', 'all-same']);
  });
});

describe('prompt', () => {
  it('states what the interviewer is waiting for, the coding state and the edge cases, and ends with the utterance', () => {
    const pending: PendingAsk = 'spaceComplexity';
    const prompt = task.buildPrompt(input('O of k for the map', { pending, coding: true, recent: [{ who: 'interviewer', text: 'Good. And the space complexity?' }] }));
    expect(prompt).toContain('Interviewer: Good. And the space complexity?');
    expect(prompt).toContain('[waiting: the space complexity | coding: yes | edge cases: empty = empty string;');
    expect(prompt.endsWith('"O of k for the map" ->')).toBe(true);
    // Keywords are for the rule; in the prompt they would only cost tokens.
    expect(prompt).not.toContain('jump back');
  });
});
