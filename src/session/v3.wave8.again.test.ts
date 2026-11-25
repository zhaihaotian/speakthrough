// Wave 8, session package, decision 8 (wave-7 verify m1): "Once more." is for a request to repeat.
// A different wording of a question that was already answered gets the fact with no lead that says
// the candidate asked twice. Each test fails on the wave-8 baseline.

import { describe, expect, it } from 'vitest';
import { sayAgain } from './effectsText';
import { build } from './testkit/ownerKit';

const ASKED_TWICE = /\b(?:once more|again|like I said|as I said)\b/i;

describe('decision 8: no "asked twice" lead on an answer given before', () => {
  it('sayAgain never leads with "Once more." or "again", and still never says the same line twice', () => {
    const fact = 'There is an unlimited supply of each value.';
    const said = [fact];
    for (let i = 0; i < 10; i += 1) said.push(sayAgain(fact, said));
    expect(new Set(said).size).toBe(said.length);
    for (const line of said) expect(line).not.toMatch(ASKED_TWICE);
  });

  it('the neutral leads for a deflection say neither yes nor "again"', () => {
    const line = "I'd take the simplest reading. What would you assume?";
    const said = [line];
    for (let i = 0; i < 5; i += 1) said.push(sayAgain(line, said, true));
    expect(new Set(said).size).toBe(said.length);
    for (const l of said) {
      expect(l).not.toMatch(ASKED_TWICE);
      expect(l).not.toMatch(/\b(?:Sure|Of course|Yes|Right)\b/);
    }
  });

  it('the verifier\'s h rows: three wordings of the reuse question, no "Once more." and no line said twice', async () => {
    const k = build({ track: 'R', mode: 'private' });
    await k.h.start();
    let t = await k.waitQuiet(1.5, 60);
    for (const q of ['can I use the same coin more than once', 'can I reuse a coin', 'is there a limit on how many of each coin']) {
      await k.say(t, q);
      t = await k.waitQuiet(1.5, k.sec() + 30);
    }
    const reuse = k.h.interviewerLines().filter((l) => /unlimited supply/i.test(l));
    expect(reuse).toHaveLength(3);
    expect(new Set(reuse).size).toBe(3);
    for (const l of reuse) expect(l).not.toMatch(ASKED_TWICE);
  }, 60000);
});
