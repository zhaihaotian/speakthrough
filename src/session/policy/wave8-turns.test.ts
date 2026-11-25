// Wave 8, policy package, decisions 2, 3 and 4: a layer-1 line that ends in a question is owed its
// answer's reply (the hint), a hold is not the rest of an explanation (the dropped reply comes
// back), and the approach question is not asked again and again into a halting explanation. Each
// test failed on the wave-8 baseline (a043fb6) unless it is marked as a guard.

import { describe, expect, it } from 'vitest';
import { CODE_V1, turnText } from '../fixtures/evidenceCoinChange';
import { sameLine } from './cues';
import { DIAGNOSED, GO_ON, GO_ON_SHORT, HINT_USE_CODE, REASK } from './talkLines';
import { early } from './wave5-kit';
import { DP } from './wave7-kit';
import { REFUSED, converse } from './wave8-kit';
import type { Cell } from './wave8-kit';

const MODES: [string, Cell | null][] = [['private (no brain)', null], ...REFUSED.map(([n, c]) => [`hybrid, ${n}`, c] as [string, Cell])];
const HINT_Q = /What can you say about the coins that are left\?$/;

describe('decision 2: the answer to a hint\'s question gets a line (M3, the verifier\'s hint script)', () => {
  /** Code written, 90 s of quiet: the check-in, "yes that is right", the hint with its question. */
  function hinted(cell: Cell | null) {
    const c = converse(cell);
    c.setCode(CODE_V1, 22);
    c.wait(125);
    const yes = c.say({ text: 'yes that is right', cat: 'answer' });
    expect(yes.d.move).toBe('hint');
    expect(yes.d.say).toMatch(HINT_Q);
    return c;
  }

  for (const [mode, cell] of MODES) {
    it(`${mode}: "the coins that are left are the best way to make the smaller amount" is owed a reply and gets the next step`, () => {
      const c = hinted(cell);
      const a = c.say({ text: 'the coins that are left are the best way to make the smaller amount', cat: 'thinking' });
      expect(c.turns.at(-1)?.owed).toBe(true);
      expect(a.d.say).toBe(HINT_USE_CODE);
    });

    it(`${mode}: "yes that is right" to the hint's question gets a line too, not the hint again`, () => {
      const c = hinted(cell);
      const hint = c.lastLine()?.say;
      const a = c.say({ text: 'yes that is right', cat: 'answer' });
      expect(c.turns.at(-1)?.owed).toBe(true);
      expect(a.d.say).not.toBeNull();
      expect(a.d.say).not.toBe(hint);
    });
  }

  it('decision 2: the answer to "Which part are you unsure about?" (a code answer\'s question) is owed a reply', () => {
    const c = converse(null);
    c.say({ text: "I would use dynamic programming with a table, that's what I'm going with", cat: 'approach', info: DP });
    c.say({ text: 'the time is O of amount times coins and the space is O of amount', cat: 'complexity', info: { time: 'O(n*k)', space: 'O(n)' } });
    c.setCode(CODE_V1, c.now() + 5);
    c.wait(c.now() + 10);
    expect(c.p.view().pending).toBeNull();
    const q = c.say({ text: 'can you check line 10 for me', cat: 'codeQuestion', gap: 1.2, facts: { lines: [{ line: 10, text: 'dp[i] = min(dp[i] , dp[i - value] + 1)' }], missingLines: [], syntax: { ok: true, line: null, message: null }, codeLines: 13, changedSinceJudge: true } });
    expect(q.d.say).toMatch(/Which part are you unsure about\?$/);
    const a = c.say({ text: 'I am not sure the minimum is right there', cat: 'answer' });
    expect(c.turns.at(-1)?.owed).toBe(true);
    expect(a.d.say).not.toBeNull();
  });

  it('guard: a turn long after the hint\'s question (over 20 s) is not owed a reply by it', () => {
    const c = hinted(null);
    c.wait(c.now() + 40);
    c.say({ text: 'okay so now I need a loop here', cat: 'thinking' });
    expect(c.turns.at(-1)?.owed).toBe(false);
  });
});

describe('decision 3: a hold is not the rest of an explanation (M5, the verifier\'s f3-pend-cont script)', () => {
  const ANSWER = 'I would use dynamic programming with a table of size amount plus one';
  const REST = 'so the table holds the fewest coins for each amount and it is one too short so the last index is out of range';
  /** "I'm done", the walkthrough question, the answer; the hold starts as its reply waits, so the reply is dropped. */
  function held(cell: Cell | null, hold = 'hmm let me think about it') {
    const c = converse(cell);
    c.setCode(CODE_V1, 22);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    c.wait(c.now() + 2);
    expect(c.lastLine()?.move).toBe('askWalkthrough');
    const a = c.say({ text: ANSWER, cat: 'answer' });
    expect(a.d.move).toBe('askFailingInput');
    const h = c.say({ text: `${ANSWER} ${hold}`, cat: 'thinking', at: a.close, dropLast: true });
    return { c, first: a.d, h: h.d };
  }

  for (const [mode, cell] of MODES) {
    it(`${mode}: the failing-input question is said again after the hold, and the diagnosis gets the DIAGNOSED line`, () => {
      const { c, first, h } = held(cell);
      expect(h.say).toBe(first.say);
      expect(c.p.view().pending).toBe('failingInput');
      c.wait(c.now() + 10);
      const g = c.say({ text: 'give me a second', cat: 'thinking' }, 2);
      expect(g.d.say).toBeNull();
      c.wait(c.now() + 8);
      const d = c.say({ text: REST, cat: 'thinking' }, 2);
      expect(DIAGNOSED as readonly string[]).toContain(d.d.say);
    });
  }

  it('decision 3: "Okay, go on." is never said to a turn whose last part is a hold ("give me a second" too)', () => {
    for (const hold of ['hmm let me think about it', 'give me a second', 'okay hold on']) {
      const { c, h } = held(null, hold);
      c.wait(c.now() + 15);
      const goOns = c.lines.filter((l) => ([...GO_ON, ...GO_ON_SHORT] as readonly string[]).includes(l.say));
      expect(h.say, hold).not.toBeNull();
      expect(goOns, hold).toEqual([]);
    }
  });

  // Changed in the refix (review M1): a hold on its own keeps the floor quiet; the question is open again.
  it('decision 3: a hold on its own after the drop (too late to be joined) gets no line, not "Okay, go on."; the question stays open', () => {
    const c = converse(null);
    c.setCode(CODE_V1, 22);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    c.wait(c.now() + 2);
    const a = c.say({ text: ANSWER, cat: 'answer' });
    const h = c.say({ text: 'give me a second', cat: 'thinking', at: a.close + 8, dropLast: true });
    expect(h.d.say).toBeNull();
    expect(c.p.view().pending).toBe('failingInput');
    c.wait(c.now() + 10);
    const d = c.say({ text: REST, cat: 'thinking' }, 2);
    expect(DIAGNOSED as readonly string[]).toContain(d.d.say);
  });

  it('guard: a continuation with content is read as the joined explanation, not answered with the dropped line', () => {
    const c = converse(null);
    c.setCode(CODE_V1, 22);
    c.say({ text: "I think I'm done", cat: 'done', gap: 1.2 });
    c.wait(c.now() + 2);
    const a = c.say({ text: ANSWER, cat: 'answer' });
    const j = c.say({ text: `${ANSWER} ${REST}`, cat: 'thinking', at: a.close, dropLast: true });
    expect(j.d.say).not.toBeNull();
    expect(j.d.say).not.toBe(a.d.say);
  });
});

describe('decision 4: the approach question is not asked three times into a halting explanation (M4)', () => {
  /** The gate question, then the evidence's halting parts (139-185 s) and the explanation (189-247 s). */
  function halting() {
    const e = early(120);
    e.talk(122, 'okay I think I will start coding now', 'startCoding');
    e.wait(135);
    const gate = e.said.find((x) => x.d.move === 'askApproachFirst');
    expect(gate?.d.say).toBeTruthy();
    for (const [at, seg] of [[139.6, 16], [165.8, 18], [173.8, 21], [189.4, 22]] as const) e.talk(at, turnText(seg, 'heard'), 'thinking', {}, 2.5);
    const explained = e.talk(206.2, turnText(25, 'heard'), 'approach', DP, 2.5);
    e.wait(260);
    return { e, explained };
  }

  it('M4: between the gate question and the explanation, at most one re-ask, and no two lines the same once their openers are set aside', () => {
    const { e } = halting();
    const lines = e.said.filter((x) => x.at > 130 && x.at < 206 && x.d.say !== null).map((x) => x.d.say as string);
    const reasks = lines.filter((l) => (REASK.approach ?? []).some((r) => sameLine(r, l)));
    expect(reasks.length, JSON.stringify(lines)).toBeLessThanOrEqual(1);
    const twice = lines.filter((l, i) => lines.slice(0, i).some((m) => sameLine(m, l)));
    expect(twice, JSON.stringify(lines)).toEqual([]);
  });

  it('guard: the explanation still gets its reply (the complexity question)', () => {
    const { explained } = halting();
    expect(explained.d.say).toMatch(/complexity/i);
  });

  it('decision 4: the repeat check sets openers aside', () => {
    expect(sameLine('How would you solve it, step by step?', 'Okay. How would you solve it, step by step?')).toBe(true);
    expect(sameLine('Sure, go ahead and run it.', 'Go ahead and run it.')).toBe(true);
    expect(sameLine('Okay, go on.', 'Okay. What steps would your solution take?')).toBe(false);
  });

  it('guard: a short turn that sets up nothing ("and of the up to the amount") still gets one re-ask', () => {
    const e = early(120);
    e.talk(122, 'okay I think I will start coding now', 'startCoding');
    e.wait(135);
    const r = e.talk(140, 'and of the up to the amount', 'thinking', {}, 2.5);
    expect((REASK.approach ?? []) as readonly string[]).toContain(r.d.say);
  });
});
