// Wave 8, policy refix (the package review's M1, M2, M3, m2). Each test failed on the wave-8 fix
// before this refix unless it is marked as a guard.
// M1: a hold on its own after a dropped reply keeps the floor quiet; the reply is not said a second time.
// M2: the reply owed to a layer-1 question looks at where the candidate is: no parking line again,
//     no approach re-ask after a hint, and that reply opens no new owed window.
// M3: after the one "Go on." into an attempt, the next attempt is not met with silence.

import { describe, expect, it } from 'vitest';
import type { CodeFacts } from '@/contracts';
import { CODE_V1 } from '../fixtures/evidenceCoinChange';
import { sameLine } from './cues';
import { ASK_STEPS, DIAGNOSED, HINT_USE_CODE, PARK_LINES, REASK } from './talkLines';
import { early } from './wave5-kit';
import { DP } from './wave7-kit';
import { converse } from './wave8-kit';

const ANSWER = 'I would use dynamic programming with a table of size amount plus one';
const REST = 'so the table holds the fewest coins for each amount and it is one too short so the last index is out of range';

describe('M1: a hold on its own after a dropped reply', () => {
  it('"give me a second" after the dropped failing-input question gets no line, and the diagnosis gets DIAGNOSED', () => {
    const c = converse(null);
    c.setCode(CODE_V1, 22);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    c.wait(c.now() + 2);
    const a = c.say({ text: ANSWER, cat: 'answer' });
    expect(a.d.move).toBe('askFailingInput');
    const h = c.say({ text: 'give me a second', cat: 'thinking', at: a.close + 8, dropLast: true });
    expect(h.d.say).toBeNull();
    c.wait(c.now() + 6);
    // The question is not said a second time into the quiet the candidate asked for.
    expect(c.lines.filter((l) => l.at > h.close).map((l) => l.say)).not.toContain(a.d.say);
    expect(c.p.view().pending).toBe('failingInput');
    const d = c.say({ text: REST, cat: 'thinking' }, 2);
    expect(DIAGNOSED as readonly string[]).toContain(d.d.say);
  });
});

const BAD: CodeFacts = {
  lines: [], missingLines: [], syntax: { ok: false, line: 5, message: 'invalid syntax' }, codeLines: 13, changedSinceJudge: true,
};
const L10: CodeFacts = {
  lines: [{ line: 10, text: 'dp[i] = min(dp[i] , dp[i - value] + 1)' }], missingLines: [],
  syntax: { ok: true, line: null, message: null }, codeLines: 13, changedSinceJudge: true,
};

/** Plan given, then complexity given or parked ("I'll start coding"), then code in the editor. */
function coding(withComplexity: boolean) {
  const c = converse(null);
  c.say({ text: "I would use dynamic programming with a table, that's what I'm going with", cat: 'approach', info: DP });
  c.wait(c.now() + 3);
  if (withComplexity) {
    c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
  } else {
    c.say({ text: "okay I'll start coding then", cat: 'startCoding' });
  }
  c.wait(c.now() + 3);
  c.setCode(CODE_V1, c.now() + 2);
  c.wait(c.now() + 10);
  return c;
}

const asksAgain = (line: string | null) =>
  line !== null && ([...PARK_LINES, ...(REASK.approach ?? []), ...ASK_STEPS] as readonly string[]).some((l) => sameLine(l, line));

describe('M2: the reply owed to a layer-1 question looks at where the candidate is', () => {
  for (const cx of [false, true]) {
    // With the complexity given the old reply was already a go-on: those two are guards.
    const label = cx ? 'guard: complexity given' : 'complexity parked';
    it(`${label}: "yeah sure" to "Want to fix that first?" gets a short go-ahead, not the parking line again`, () => {
      const c = coding(cx);
      c.say({ text: 'can you check my code', cat: 'codeQuestion', gap: 1.2, facts: BAD });
      const y = c.say({ text: 'yeah sure', cat: 'answer', facts: BAD });
      expect(c.turns.at(-1)?.owed).toBe(true);
      expect(y.d.say).not.toBeNull();
      expect(asksAgain(y.d.say), y.d.say ?? '').toBe(false);
      expect(y.d.say).not.toMatch(/complexity/i);
    });
    it(`${label}: "oh never mind I see it now" to "Which part are you unsure about?" gets a short go-ahead`, () => {
      const c = coding(cx);
      c.say({ text: 'can you check line 10 for me', cat: 'codeQuestion', gap: 1.2, facts: L10 });
      const n = c.say({ text: 'oh never mind I see it now', cat: 'thinking', facts: L10 });
      expect(n.d.say).not.toBeNull();
      expect(asksAgain(n.d.say), n.d.say ?? '').toBe(false);
      expect(n.d.say).not.toMatch(/complexity/i);
    });
  }

  it('after the hint and "Okay. How would you use that in your code?", the code talk gets no approach re-ask', () => {
    const c = converse(null);
    c.setCode(CODE_V1, 22);
    c.wait(125);
    c.say({ text: 'yes that is right', cat: 'answer' });
    const u = c.say({ text: 'the coins that are left are the best way to make the smaller amount', cat: 'thinking' });
    expect(u.d.say).toBe(HINT_USE_CODE);
    c.say({ text: 'so here I need to take dp of i minus the coin', cat: 'thinking', info: DP }, 3);
    // HINT_USE_CODE is itself the reply to an open question: it opens no new owed window.
    expect(c.turns.at(-1)?.owed).toBe(false);
    c.say({ text: 'okay and then I return the last one', cat: 'thinking' }, 3);
    c.wait(c.now() + 15);
    const after = c.lines.filter((l) => l.at > u.close).map((l) => l.say);
    expect(after.filter(asksAgain), JSON.stringify(after)).toEqual([]);
  });
});

describe('M3: after the one "Go on." into an attempt, the next attempt is not met with silence', () => {
  function twoAttempts() {
    const e = early(120);
    e.talk(122, 'okay I think I will start coding now', 'startCoding');
    e.wait(135);
    const a = e.talk(140, 'assume we have an array where each slot holds the fewest coins needed for that amount', 'answer', {}, 2.5);
    e.wait(a.closedAt + 12);
    const b = e.talk(a.closedAt + 14, 'and the slot is equal to the smallest of the earlier slots that a coin can reach plus one', 'answer', {}, 2.5);
    e.wait(b.closedAt + 30);
    return { e, b };
  }

  it('the second part gets a line within 8 s of its close', () => {
    const { e, b } = twoAttempts();
    const reply = e.said.find((x) => x.at > b.closedAt && x.at <= b.closedAt + 8 && x.d.say !== null);
    expect(reply?.d.say, JSON.stringify(e.said.filter((x) => x.at > 130).map((x) => x.d.say))).toBeTruthy();
  });

  it('guard: still at most one re-ask of the approach question after the gate', () => {
    const { e } = twoAttempts();
    const lines = e.said.filter((x) => x.at > 136 && x.d.say !== null).map((x) => x.d.say as string);
    const reasks = lines.filter((l) => (REASK.approach ?? []).some((r) => sameLine(r, l)));
    expect(reasks.length, JSON.stringify(lines)).toBeLessThanOrEqual(1);
  });
});

describe('M3 refix: an attempt that got its own line is not answered again by the tick', () => {
  it('guard (passes before the refix, fails on its first draft): "Mm-hm. Keep going." to the joined attempt is not followed by "Okay. Take your time." 5 s later', () => {
    const c = converse(null);
    c.setCode(CODE_V1, 22);
    c.wait(23);
    const text = 'okay so now I need a loop here okay so now I need a loop over the coins';
    const a = c.say({ text: 'okay so now I need a loop here', cat: 'answer' }, 8);
    const b = c.say({ text, cat: 'answer', at: a.close, dropLast: true });
    const d = c.say({ text, cat: 'answer', at: b.close, dropLast: true });
    c.wait(c.now() + 12);
    const after = c.lines.filter((l) => l.at >= d.close).map((l) => l.say);
    expect(after.length, JSON.stringify(after)).toBeLessThanOrEqual(1);
  });
});

describe('m2: a line that is only an opener', () => {
  it('"Okay." is the same line as "Okay." (the brain guard "repeats a recent line" sees it)', () => {
    expect(sameLine('Okay.', 'Okay.')).toBe(true);
    expect(sameLine('Sure.', 'Okay.')).toBe(false);
  });
});
