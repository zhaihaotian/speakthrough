import { describe, expect, it } from 'vitest';
import { makeProblem } from '../fakeServices';
import { buildCatalog, matchesFilter, NO_FILTER, topicsOf, toRow } from './catalog';

const twoSum = makeProblem();
const windows = makeProblem({ id: 'longest-window', title: 'Longest Window', difficulty: 'medium', topics: ['strings', 'Sliding Window'] });
const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', difficulty: 'hard', topics: ['graphs'], source: 'pasted' });

describe('catalog', () => {
  it('rows carry only public fields', () => {
    expect(Object.keys(toRow(twoSum)).sort()).toEqual(['difficulty', 'id', 'source', 'title', 'topics']);
  });

  it('keeps bank and own apart, and a bank id wins a clash', () => {
    const clash = makeProblem({ id: 'two-sum', title: 'Impostor', source: 'pasted' });
    const catalog = buildCatalog([twoSum, windows], [mine, clash]);
    expect(catalog.bank.map((r) => r.id)).toEqual(['two-sum', 'longest-window']);
    expect(catalog.own.map((r) => r.id)).toEqual(['own-islands']);
    expect(catalog.byId.get('two-sum')?.title).toBe('Two Sum');
    expect(catalog.byId.get('own-islands')).toBe(mine);
  });

  it('filters by words in the title, by difficulty and by topic', () => {
    const row = toRow(windows);
    expect(matchesFilter(row, NO_FILTER)).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'window LONG' })).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'window graph' })).toBe(false);
    expect(matchesFilter(row, { ...NO_FILTER, difficulty: 'easy' })).toBe(false);
    expect(matchesFilter(row, { ...NO_FILTER, difficulty: 'medium', topic: 'sliding window' })).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, topic: 'graphs' })).toBe(false);
  });

  it('searches topics only when asked to, so a search cannot give a technique away by accident', () => {
    const row = toRow(windows);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'sliding' })).toBe(false);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'sliding' }, false)).toBe(false);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'sliding LONG' }, true)).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'sliding graph' }, true)).toBe(false);
  });

  it('lists each topic once, alphabetically', () => {
    const again = makeProblem({ id: 'x', topics: ['Arrays', 'strings'] });
    expect(topicsOf([twoSum, windows, again].map(toRow))).toEqual(['arrays', 'hash map', 'Sliding Window', 'strings']);
  });
});
