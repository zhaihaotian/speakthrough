import { describe, expect, it } from 'vitest';
import { bigOClass, compareBigO, normalizeBigO, sameBigO } from './bigO';

describe('normalizeBigO', () => {
  it.each([
    ['O(n)', 'O(n)'], ['o(N)', 'O(n)'], ['O(n^2)', 'O(n^2)'], ['O(n²)', 'O(n^2)'], ['O(n*n)', 'O(n^2)'],
    ['O(n log n)', 'O(n log n)'], ['O(nlogn)', 'O(n log n)'], ['O(n * log(n))', 'O(n log n)'], ['O(log n)', 'O(log n)'],
    ['O(1)', 'O(1)'], ['O(n+m)', 'O(m+n)'], ['O(m + n)', 'O(m+n)'], ['O(nm)', 'O(m*n)'], ['O(n*m)', 'O(m*n)'],
    ['O(2^n)', 'O(2^n)'], ['O(n!)', 'O(n!)'], ['O(k)', 'O(k)'], ['O(sqrt(n))', 'O(sqrt(n))'], ['O(n*k log k)', 'O(k*n log k)'],
    ['big O of n squared', 'O(n^2)'], ['o of n', 'O(n)'], ['O of n log n', 'O(n log n)'], ['linear time', 'O(n)'],
    ['constant space', 'O(1)'], ['quadratic', 'O(n^2)'], ["That's O(n) time and O(k) space", 'O(n)'],
    ['order of n', 'O(n)'], ['O of n times m', 'O(m*n)'], ['O(V+E)', 'O(e+v)'],
  ])('%s → %s', (raw, want) => {
    expect(normalizeBigO(raw)).toBe(want);
  });

  it('returns null when there is no complexity', () => {
    expect(normalizeBigO('I think it works')).toBeNull();
    expect(normalizeBigO('')).toBeNull();
    expect(normalizeBigO(null)).toBeNull();
    expect(normalizeBigO('O(what do you mean by that exactly, hmm)')).toBeNull();
  });
});

describe('comparing', () => {
  it('sameBigO ignores spelling', () => {
    expect(sameBigO('O(n²)', 'o(n*n)')).toBe(true);
    expect(sameBigO('O(n)', 'O(n log n)')).toBe(false);
    expect(sameBigO(null, 'O(n)')).toBe(false);
  });
  it('bigOClass renames variables', () => {
    expect(bigOClass('O(k)')).toBe('O(n)');
    expect(bigOClass('O(n*m)')).toBe('O(n^2)');
    expect(bigOClass('O(n+m)')).toBe('O(n)');
    expect(bigOClass('O(n log k)')).toBe('O(n log n)');
  });
  it('compareBigO orders growth classes', () => {
    expect(compareBigO('O(n)', 'O(n^2)')).toBeLessThan(0);
    expect(compareBigO('O(n log n)', 'O(n)')).toBeGreaterThan(0);
    expect(compareBigO('O(k)', 'O(n)')).toBe(0);
    expect(compareBigO('O(1)', 'O(log n)')).toBeLessThan(0);
    expect(compareBigO('nonsense', 'O(n)')).toBeNull();
  });
});

// Wave 4, N4 (ai request 1): a spoken claim in words is never turned into a product of letters.
describe('word factors', () => {
  it.each([
    'O(amount * coins)', 'O of amount times number of coins', 'O(amount times coins)', 'O(coins)', 'O(amount)', 'O(um)x',
  ])('%s has no canonical form (never letter soup)', (raw) => {
    const out = normalizeBigO(raw);
    if (out !== null) expect(out).not.toMatch(/[a-z]\*[a-z]\*[a-z]/);
    if (/amount|coins/.test(raw)) expect(out).toBeNull();
  });

  it('one- and two-letter products and log/sqrt are unchanged', () => {
    expect(normalizeBigO('O(nm)')).toBe('O(m*n)');
    expect(normalizeBigO('O(nk)')).toBe('O(k*n)');
    expect(normalizeBigO('O(n log n)')).toBe('O(n log n)');
    expect(normalizeBigO('O(sqrt(n))')).toBe('O(sqrt(n))');
    expect(normalizeBigO('O(n*k log k)')).toBe('O(k*n log k)');
    expect(compareBigO('O(amount * coins)', 'O(n*k)')).toBeNull();
  });
});
