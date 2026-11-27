import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { EVIDENCE_SEGMENTS, EVIDENCE_TURNS } from './fixtures/evidenceCoinChange';
import { PROFANITY, closeAfterMs, endingOf, isFillerOnly, joinText, liveTipAllowed } from './turnText';

const FLOOR = DEFAULT_ROUTING.floor;

/** Groups the evidence segments into turns with the floor rules, from the fixture's timings. */
function assemble(): number[][] {
  const turns: number[][] = [];
  let current: number[] = [];
  EVIDENCE_SEGMENTS.forEach((seg, i) => {
    const prev = EVIDENCE_SEGMENTS[i - 1];
    if (prev && current.length > 0) {
      const text = current.map((j) => EVIDENCE_SEGMENTS[j]?.draft ?? '').join(' ');
      const wait = closeAfterMs(endingOf(text), FLOOR);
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
    expect(endingOf(text)).toBe(ending);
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

  it('pieces of text join with single spaces, nothing empty', () => {
    expect(joinText([' so dp of i', '', 'is the fewest coins '])).toBe('so dp of i is the fewest coins');
  });

  it('A22: no live tip under 6 words, on profanity, on Chinese turns', () => {
    const long = 'So I will keep an array where each entry holds the fewest coins';
    expect(liveTipAllowed({ text: long })).toBe(true);
    expect(liveTipAllowed({ text: 'I think I know it' })).toBe(false);
    expect(liveTipAllowed({ text: `${long} ${PROFANITY[0] ?? ''}` })).toBe(false);
    expect(liveTipAllowed({ text: long, lang: 'mixed' })).toBe(false);
    expect(liveTipAllowed({ text: 'Oh no this is so frustrating' })).toBe(false);
    // Ordinary words that merely start like a banned one are fine.
    expect(liveTipAllowed({ text: 'hello there, I assume the class passes every test' })).toBe(true);
  });
});
