// Fix wave 3 (verify-acceptance M2, decision 5): the crash question never names one subscript
// unless a fact says which one overflowed.
import { describe, expect, it } from 'vitest';
import { moment } from './brainMoments';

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
