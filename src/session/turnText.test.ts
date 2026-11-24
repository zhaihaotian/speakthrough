import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { EVIDENCE_SEGMENTS, EVIDENCE_TURNS } from './fixtures/evidenceCoinChange';
import {
  PROFANITY, beyondRepeat, closeAfterMs, endingOf, isFillerOnly, langOf, liveTipAllowed, wordsDiffer,
} from './turnText';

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
