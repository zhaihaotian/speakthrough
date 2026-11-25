// Wave 8b, item 3 (wave-8 verify M2, m8; wave 8 decision 8): a fact that answers a question is said
// plainly. A fact said again gets a lead that does not sound like "yes" ("Sure.", "Of course.",
// "Right.") and does not sound doubtful ("Hmm."); a request to repeat still replays the line itself.
// The again-neg rows fail on d8f4a29 ("Sure. Every coin value is a positive integer.").

import { describe, expect, it } from 'vitest';
import { sayAgain } from './effectsText';
import { build } from './testkit/ownerKit';
import type { Opts } from './testkit/ownerKit';
import { goTo } from './testkit/v3';

// Wave 10: in hybrid mode a silent verdict no longer gets layer 1's fact (it is unanswered, asked
// again, then held over), and a fact said again is worded by the model, not led by sayAgain. The
// lead wording is layer 1's, so M2 runs with no model engine on both tracks (wave 11: these rows
// were Private mode; layer 1 words the replies the same way when no engine can be asked).
const MODES: [string, Opts][] = [
  ['no model', { track: 'R' }],
  ['no model, track S', { track: 'S', noModel: true }],
];
// A replay is still layer 1's in hybrid mode: the fact is said by a model that agrees with layer 1
// (ownerKit `echo`, the rule-only clarifier's answer), and "repeat that" replays it.
const REPLAY_MODES: [string, Opts][] = [
  ['no model', { track: 'R' }],
  ['hybrid, a model that agrees with layer 1', { track: 'S', echo: true }],
];

/** A lead a listener takes for "yes", or for doubt. */
const YES_LEAD = /^(?:Sure|Of course|Yes|Yeah|Right|Exactly|Correct)\b/i;
const DOUBT_LEAD = /^(?:Hmm|Well)\b/i;

/** The verifier's again-neg script: questions whose answer is "no", each asked in a second wording. */
const NEG = ['can the coins be negative', 'are negative coins allowed', 'can there be duplicate coins',
  'are duplicate coin values allowed', 'can the coin list be empty', 'is an empty coin list allowed'];

async function ask(o: Opts, questions: readonly string[]) {
  const k = build(o);
  await k.h.start();
  let t = await k.waitQuiet(1.5, 60);
  for (const q of questions) {
    await k.say(t, q);
    t = await k.waitQuiet(1.5, k.sec() + 30);
  }
  await goTo(k.h, k.sec() + 10);
  return { k, lines: k.h.interviewerLines().slice(1) };
}

describe('M2: a "no" fact said again has no lead that sounds like yes', () => {
  for (const [label, o] of MODES) {
    it(`${label}: "are negative coins allowed" and "is an empty coin list allowed" get the plain fact`, async () => {
      const { lines } = await ask(o, NEG);
      const negative = lines.filter((l) => /positive integer\.$/.test(l));
      const empty = lines.filter((l) => /never empty\.$/.test(l));
      expect(negative).toHaveLength(2);
      expect(empty).toHaveLength(2);
      expect(new Set(lines).size).toBe(lines.length);
      for (const line of lines) {
        expect(line).not.toMatch(YES_LEAD);
        expect(line).not.toMatch(DOUBT_LEAD);
      }
    }, 60_000);
  }
});

describe('m8: no "Hmm." lead, and no "yes" lead, on any line said again', () => {
  it('sayAgain on a fact: plain leads only, each line different', () => {
    const fact = 'Every coin value is a positive integer.';
    const said = [fact];
    for (let i = 0; i < 12; i += 1) said.push(sayAgain(fact, said));
    expect(new Set(said).size).toBe(said.length);
    for (const line of said) {
      expect(line).not.toMatch(YES_LEAD);
      expect(line).not.toMatch(DOUBT_LEAD);
    }
  });

  it('sayAgain on a deflection: no "Hmm." lead', () => {
    const line = 'What do you think? Walk me through your reasoning.';
    const said = [line];
    for (let i = 0; i < 6; i += 1) said.push(sayAgain(line, said, true));
    expect(new Set(said).size).toBe(said.length);
    for (const l of said) expect(l).not.toMatch(/\bHmm\b/);
  });
});

describe('guard: a real request to repeat still gets the line itself', () => {
  for (const [label, o] of REPLAY_MODES) {
    it(`${label}: "sorry can you repeat that" after the fact replays it word for word, with its replay note`, async () => {
      const { k } = await ask(o, ['are negative coins allowed', 'sorry can you repeat that']);
      const fact = 'Every coin value is a positive integer.';
      expect(k.plays.filter((p) => p.text === fact)).toHaveLength(2);
      expect(k.h.view().lines.some((l) => l.who === 'system' && l.text === 'Replaying the last line')).toBe(true);
    }, 60_000);
  }
});
