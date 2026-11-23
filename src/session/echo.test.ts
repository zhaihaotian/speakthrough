import { describe, expect, it } from 'vitest';
import { inventedNames, quotesCandidate } from './echo';

describe('which names in the code are the candidate\'s own', () => {
  it('keeps names with an underscore, a digit or an inner capital; plain words say nothing', () => {
    const code = 'def longest_run(s):\n    lastSeen = {}\n    seen2 = set()\n    left = 0\n    for i, ch in enumerate(s):\n        _x = i\n';
    expect([...inventedNames(code)].sort()).toEqual(['lastseen', 'longest_run', 'seen2']);
    expect(inventedNames('')).toEqual(new Set());
  });
});

describe('does a model-written line quote the candidate?', () => {
  const known = 'Can you do better?\nGiven a string, find the length of the longest substring.\ndef longest_run(s: str) -> int:';

  it('a name they invented, unless the interviewer has it too', () => {
    const code = 'def longest_run(s):\n    last_seen = {}\n';
    expect(quotesCandidate('How do you update last_seen?', { said: [], code, known })).toBe(true);
    expect(quotesCandidate('What does longest_run return for an empty string?', { said: [], code, known })).toBe(false);
    expect(quotesCandidate('How do you update last_seen?', { said: [], code, known: `${known}\nlast_seen = {}` })).toBe(false);
  });

  it('four words in a row from what they said, unless the prewritten line or the problem has them', () => {
    const said = ['I would keep the last index of every character.'];
    expect(quotesCandidate('So you keep the last index of each one?', { said, code: '', known })).toBe(true);
    expect(quotesCandidate('So you keep an index per character?', { said, code: '', known })).toBe(false);
    expect(quotesCandidate('Find the length of the longest substring.', {
      said: ['I need the length of the longest substring.'], code: '', known,
    })).toBe(false);
    expect(quotesCandidate('', { said, code: 'x_1 = 0', known })).toBe(false);
    expect(quotesCandidate('Anything at all here.', { said: [], code: '', known: '' })).toBe(false);
  });
});
