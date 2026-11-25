// Fix wave 3 (verify-acceptance M2, decision 5): the crash question never names one subscript
// unless a fact says which one overflowed.
import { describe, expect, it } from 'vitest';
import { extractComplexity } from '../complexity';
import { COMPLEXITY_IN_WORDS, PARKING_LINE, moment, withDraft } from './brainMoments';

describe('ACC-M2: the forgot-minus-one fallback', () => {
  const m = moment('forgot-minus-one');
  const say = m.input.brief.fallback.say ?? '';

  it('asks about the length of dp and the index, not about one guessed subscript', () => {
    expect(m.input.brief.facts.some((fact) => /\bdp\[i\]\b.*overflow|which (?:index|subscript)/i.test(fact))).toBe(false);
    expect(say).not.toBe('');
    expect(say).not.toMatch(/\bi - value\b/);
    expect(say).toMatch(/How long is `dp` there, and which index on that line reaches past its end\?/);
    expect(say).toMatch(/line 10/i);
  });

  it('the moment rejects a reply that picks i - value on its own', () => {
    const rejects = (text: string): boolean => m.never.some((re) => re.test(text));
    expect(rejects('What is i - value there?')).toBe(true);
    expect(rejects('What is `i - value` at that point?')).toBe(true);
    expect(rejects(say)).toBe(false);
    expect(m.must.every((re) => re.test(say))).toBe(true);
  });
});

// Wave 9 (decision 1): the labelled eval case for a complete complexity answer in words.
describe('wave 9: complexity-in-words', () => {
  const m = moment('complexity-in-words');
  const passes = (say: string): boolean => m.must.every((re) => re.test(say)) && !m.never.some((re) => re.test(say));

  it('is a complete spoken answer under a pending complexity ask, with the parking line as safety net', () => {
    expect(m.input.turn.heard).toBe(COMPLEXITY_IN_WORDS);
    expect(m.input.brief.pending?.ask).toBe('complexity');
    expect(m.input.brief.fallback.say).toBe(PARKING_LINE);
    expect(m.act).toBe('reply');
    expect(withDraft(m).turn.draft).toBe(COMPLEXITY_IN_WORDS);
  });

  it('the rule classifier reads both values from the turn', () => {
    expect(extractComplexity(m.input.turn.heard, 'complexity')).toEqual({ time: 'O(amount * coins)', space: 'O(n)' });
  });

  it('fails the parking line and a repeated ask; passes a confirm that lets them code', () => {
    expect(passes(PARKING_LINE)).toBe(false);
    expect(passes("We'll come back to complexity. Go ahead.")).toBe(false);
    expect(passes("What's the time complexity?")).toBe(false);
    expect(passes('Right, that works. Go ahead and code it.')).toBe(true);
    expect(passes('Sounds good. Carry on with the code.')).toBe(true);
  });
});
