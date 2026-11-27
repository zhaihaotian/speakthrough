import { describe, expect, it } from 'vitest';
import { makeProblem } from '../fakeServices';
import { buildCatalog, matchesFilter, NO_FILTER, toRow } from './catalog';

const twoSum = makeProblem();
const windows = makeProblem({ id: 'longest-window', title: 'Longest Window', difficulty: 'medium', topics: ['strings', 'Sliding Window'] });
const mine = makeProblem({ id: 'own-islands', title: 'Count Islands', difficulty: 'hard', topics: ['graphs'], source: 'pasted' });

describe('catalog', () => {
  it('rows carry only public fields, and no topics', () => {
    expect(Object.keys(toRow(twoSum)).sort()).toEqual(['difficulty', 'id', 'source', 'title']);
  });

  it('keeps bank and own apart, and a bank id wins a clash', () => {
    const clash = makeProblem({ id: 'two-sum', title: 'Impostor', source: 'pasted' });
    const catalog = buildCatalog([twoSum, windows], [mine, clash]);
    expect(catalog.bank.map((r) => r.id)).toEqual(['two-sum', 'longest-window']);
    expect(catalog.own.map((r) => r.id)).toEqual(['own-islands']);
    expect(catalog.byId.get('two-sum')?.title).toBe('Two Sum');
    expect(catalog.byId.get('own-islands')).toBe(mine);
  });

  it('filters by words in the title and by difficulty', () => {
    const row = toRow(windows);
    expect(matchesFilter(row, NO_FILTER)).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'window LONG' })).toBe(true);
    expect(matchesFilter(row, { ...NO_FILTER, query: 'window graph' })).toBe(false);
    expect(matchesFilter(row, { ...NO_FILTER, difficulty: 'easy' })).toBe(false);
    expect(matchesFilter(row, { query: 'long', difficulty: 'medium' })).toBe(true);
  });

  it('never searches topics, so a search cannot give a technique away', () => {
    expect(matchesFilter(toRow(windows), { ...NO_FILTER, query: 'sliding' })).toBe(false);
  });
});
