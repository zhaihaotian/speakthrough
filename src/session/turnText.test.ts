import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { EVIDENCE_SEGMENTS, EVIDENCE_TURNS } from './fixtures/evidenceCoinChange';
import {
  PROFANITY, answersPendingSoFar, beyondRepeat, closeAfterMs, endingOf, hasComplexityWords, heardFitsDraft, isFillerOnly,
  langOf, liveTipAllowed, textSize, wordsDiffer,
} from './turnText';
import { piecesOf } from './hearing';

const FLOOR = DEFAULT_ROUTING.floor;

/** Groups the evidence segments into turns with the floor rules, from the fixture's timings. */
function assemble(): number[][] {
  const turns: number[][] = [];
  let current: number[] = [];
  EVIDENCE_SEGMENTS.forEach((seg, i) => {
    const prev = EVIDENCE_SEGMENTS[i - 1];
    if (prev && current.length > 0) {
      const text = current.map((j) => EVIDENCE_SEGMENTS[j]?.draft ?? '').join(' ');
      const wait = closeAfterMs(endingOf(text, { pending: false, lastUnit: prev.draft }), FLOOR);
      if ((seg.startedAt - prev.endedAt) * 1000 >= wait) {
        turns.push(current);
        current = [];
      }
    }
    current.push(i);
  });
  if (current.length > 0) turns.push(current);
  return turns;
}

describe('turn text rules', () => {
  it('assembler table: the evidence segments group into EVIDENCE_TURNS with the fixture timings', () => {
    expect(assemble()).toEqual(EVIDENCE_TURNS.map((t) => [...t]));
  });

  it.each([
    ['Like how many consent will it have', 'addressed'],
    ['Is that okay', 'addressed'],
    ['What do you mean what I assume', 'addressed'],
    ['Wait can I help me check the line 11th grammar', 'addressed'],
    ['I think I finished', 'addressed'],
    ['so I would use a hash map, is that right', 'addressed'],
    ['Assume that we have a', 'dangling'],
    ['Uh okay and So left first left let me', 'dangling'],
    ['Um', 'dangling'],
    ['', 'dangling'],
    ['You be the amount', 'complete'],
    ['Yeah I think I finished you can take a look at my code and let me run first', 'complete'],
  ] as const)('"%s" ends %s', (text, ending) => {
    expect(endingOf(text, { pending: false })).toBe(ending);
  });

  it('an answer to a pending question with 4 content words closes like an addressed turn', () => {
    expect(endingOf('Yeah we definitely return -1', { pending: true })).toBe('addressed');
    expect(endingOf('Yeah we definitely return -1', { pending: false })).toBe('complete');
    expect(endingOf('yeah okay', { pending: true })).toBe('complete');
  });

  it('close delays come from routing.floor', () => {
    expect(closeAfterMs('addressed', FLOOR)).toBe(1200);
    expect(closeAfterMs('complete', FLOOR)).toBe(2500);
    expect(closeAfterMs('dangling', FLOOR)).toBe(4500);
  });

  it('A10 (session part): filler-only text is recognised, words are not', () => {
    expect(isFillerOnly('Um ah')).toBe(true);
    expect(isFillerOnly('uh, hmm...')).toBe(true);
    expect(isFillerOnly('')).toBe(true);
    expect(isFillerOnly('Um ah okay')).toBe(false);
  });

  it('late final de-duplication: only the words beyond the closed turn\'s tail are new', () => {
    expect(beyondRepeat('Like how many consent will it', 'how many consent will it')).toBe('');
    expect(beyondRepeat('Like how many consent will it', 'consent will it have')).toBe('have');
    expect(beyondRepeat('Is that okay', 'Is that okay?')).toBe('');
    expect(beyondRepeat('Is that okay', 'So the next part')).toBe('So the next part');
  });

  it('language of a draft and word comparison', () => {
    expect(langOf('你 的 line')).toBe('mixed');
    expect(langOf('这一行有问题')).toBe('zh');
    expect(langOf('line eleven')).toBe('en');
    expect(wordsDiffer('Is that okay?', 'is that okay')).toBe(false);
    expect(wordsDiffer('how many coins', 'how many consent')).toBe(true);
  });

  it('A22: no live tip when hearing changed a word, under 6 words, on profanity, on Chinese turns', () => {
    const long = 'So I will keep an array where each entry holds the fewest coins';
    expect(liveTipAllowed({ text: long })).toBe(true);
    expect(liveTipAllowed({ text: long, heardAs: 'So I will keep an area where each entry holds the fewest coins' })).toBe(false);
    expect(liveTipAllowed({ text: 'I think I know it' })).toBe(false);
    expect(liveTipAllowed({ text: `${long} ${PROFANITY[0] ?? ''}` })).toBe(false);
    expect(liveTipAllowed({ text: long, lang: 'mixed' })).toBe(false);
    expect(liveTipAllowed({ text: 'Oh no this is so frustrating' })).toBe(false);
    // Ordinary words that merely start like a banned one are fine.
    expect(liveTipAllowed({ text: 'hello there, I assume the class passes every test' })).toBe(true);
  });
});

describe('fix wave 3: pure rules', () => {
  it('TT-m2: a late final repeats the closed turn only with 2+ words, or when one word is all it says', () => {
    expect(beyondRepeat('so we start from zero is that right', 'right so then we fill the table')).toBe('right so then we fill the table');
    expect(beyondRepeat('so we start from zero is that right', 'that right so then')).toBe('so then');
    expect(beyondRepeat('so we start from zero is that right', 'right')).toBe('');
  });

  it('TT-M5: hearing far shorter than the draft does not fit it; Han counts by characters', () => {
    const draft = 'so I will use a table of size amount plus one and fill it from the bottom up';
    expect(heardFitsDraft({ text: 'okay' }, draft)).toBe(false);
    expect(heardFitsDraft({ text: 'so I use a table of amount plus one' }, draft)).toBe(true);
    expect(heardFitsDraft({ text: 'yes' }, 'yes I think so')).toBe(true);
    expect(textSize('我觉得可以用动态规划来做这个题目')).toBe(8);
    expect(heardFitsDraft({ text: 'I think we can use dynamic programming' }, '我觉得可以用动态规划来做这个题目')).toBe(true);
    expect(heardFitsDraft({ text: 'dp', original: '我觉得可以用动态规划来做这个题目' }, draft)).toBe(true);
  });

  it('ACC-M1: under a complexity question only a text with complexity words completes the answer', () => {
    expect(answersPendingSoFar('complexity', 'so dp of i means the smallest number of coins')).toBe(false);
    expect(answersPendingSoFar('timeComplexity', 'it is O(n times amount)')).toBe(true);
    expect(answersPendingSoFar('complexity', 'linear in the amount')).toBe(true);
    expect(answersPendingSoFar('otherCases', 'an empty list of coins')).toBe(true);
    expect(answersPendingSoFar(null, 'anything')).toBe(false);
    expect(hasComplexityWords('big O of n squared')).toBe(true);
    expect(hasComplexityWords('we fill the table bottom up')).toBe(false);
  });

  it('TT-M4: hearing pieces leave out the Chinese holds and stay under the clip cap', () => {
    const pieces = piecesOf({ fromMs: 10_000, toMs: 16_000, voiceMs: 16_000, gaps: [{ fromMs: 12_300, toMs: 15_000 }] }, 300, 30_000);
    expect(pieces).toEqual([{ fromMs: 9700, toMs: 12_300 }, { fromMs: 15_000, toMs: 16_300 }]);
    const long = piecesOf({ fromMs: 0, toMs: 45_000, voiceMs: 45_000 }, 300, 30_000);
    expect(long).toEqual([{ fromMs: -300, toMs: 29_700 }, { fromMs: 29_700, toMs: 45_300 }]);
  });
});

describe('wave 4: pure rules', () => {
  it('review m3: a 2-word piece does not replace a 10-word draft; drafts from 5 words are checked', () => {
    const draft = 'so I will use a table of amount plus one';
    expect(heardFitsDraft({ text: 'so I' }, draft)).toBe(false);
    expect(heardFitsDraft({ text: 'so I use a table of amount' }, draft)).toBe(true);
    expect(heardFitsDraft({ text: 'okay' }, 'we fill it bottom up')).toBe(false);
    expect(heardFitsDraft({ text: 'yes' }, 'yes I think so')).toBe(true);
    // Mandarin still works: Han text has no spaces.
    expect(heardFitsDraft({ text: 'I think we can use dynamic programming' }, '我觉得可以用动态规划来做这个题目')).toBe(true);
  });

  it('review m5: spoken complexity claims count as complexity words', () => {
    for (const text of ['it is o of n', 'oh of n', 'o n times k', 'n log n', 'it is just o of amount']) {
      expect(hasComplexityWords(text), text).toBe(true);
      expect(answersPendingSoFar('complexity', text), text).toBe(true);
    }
    expect(hasComplexityWords('so we go on to the next coin')).toBe(false);
  });
});
