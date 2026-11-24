// Iteration 2, wave 4, policy part 1: lead decision 7 (the complexity question after coding) and
// the re-check findings N1, N2 and N3 (docs/briefs/iter2/wave4.md). Each test failed before the fix.
// The evidence session is carried past its end by wave4-path.ts: the pass path (V3 passes every
// hidden test) and the wrap path (End pressed, the code never passed).

import { describe, expect, it } from 'vitest';
import type { Decision } from '@/contracts';
import { questionSentence } from './cues';
import { extend, passed } from './wave4-path';
import { PARK_LINES } from './talkLines';

const COMPLEXITY_Q = /complexit|running time|work grow|extra memory/i;
const asksComplexity = (line: string | null): boolean => COMPLEXITY_Q.test(questionSentence(line ?? '') ?? '');
const parks = (line: string | null): boolean =>
  (PARK_LINES as readonly string[]).includes(line ?? '') || /see it in code|after the code|come back to/i.test(line ?? '');

describe('decision 7 / N1: "I don\'t know" after the pass', () => {
  for (const track of ['R', 'S'] as const) {
    it(`${track}: never the before-coding parking line; a short explanation of the question, then it moves on`, () => {
      const path = passed(track);
      expect(asksComplexity(path.lines().at(-1) ?? null), path.lines().join(' | ')).toBe(true);
      const first = path.talk(615, 'I do not know', 'answer');
      expect(parks(first.say), first.say ?? '').toBe(false);
      expect(first.say ?? '').not.toMatch(/\b(good|great)\b/i);
      expect(first.say ?? '').toMatch(/I mean/);
      const second = path.talk(630, "I'm not sure, sorry", 'answer');
      expect(parks(second.say), second.say ?? '').toBe(false);
      expect(asksComplexity(second.say)).toBe(false);
      expect(String(path.p.view().pending)).not.toMatch(/omplexity/);
      path.wait(680);
      const after = path.said.filter((x) => x.at > 630).map((x) => x.d.say ?? '');
      // What follows does not open with praise for an answer nobody gave.
      for (const line of after) expect(line, line).not.toMatch(/^(Good|Great|Right)\b/);
      expect(after.filter((l) => asksComplexity(l))).toEqual([]);
    });
  }

  it('the stuck category is treated the same way ("I have no idea")', () => {
    const path = passed('R');
    const d = path.talk(615, 'I have no idea', 'stuck');
    expect(parks(d.say)).toBe(false);
    expect(d.say ?? '').toMatch(/I mean/);
  });
});

describe('decision 7 / N3: at most two complexity questions after the pass', () => {
  for (const track of ['R', 'S'] as const) {
    it(`${track}: two bare answers do not bring a third ask; the interview moves on`, () => {
      const path = passed(track);
      path.talk(615, 'So we loop over the amount and for each amount we try every coin', 'answer');
      path.talk(640, 'Yeah so that is how it works', 'answer');
      path.talk(665, 'We just fill the table from left to right', 'answer');
      path.wait(720);
      const asks = path.said.filter((x) => asksComplexity(x.d.say));
      expect(asks.length, path.lines().join(' | ')).toBeLessThanOrEqual(2);
      expect(String(path.p.view().pending)).not.toMatch(/omplexity/);
    });
  }

  it('"what do you mean" counts as the second ask', () => {
    const path = passed('R');
    path.talk(615, 'What do you mean', 'clarifyLast');
    path.talk(630, 'So we loop over the amount', 'answer');
    path.talk(650, 'Yeah that is it', 'answer');
    expect(path.said.filter((x) => asksComplexity(x.d.say)).length, path.lines().join(' | ')).toBeLessThanOrEqual(2);
  });

  it('a stated complexity after the pass is taken, with no further ask', () => {
    const path = passed('R');
    const d = path.talk(615, 'It is O of amount times coins time and O of amount space', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    expect(asksComplexity(d.say)).toBe(false);
    expect(path.p.view().complexity.time).not.toBeNull();
    expect(path.p.view().complexity.space).toBe('O(n)');
  });
});

describe('decision 7 / N2: the wrap-up asks the complexity once when the code never passed', () => {
  const end = (track: 'R' | 'S'): { path: ReturnType<typeof extend>; d: Decision } => {
    const path = extend(track);
    path.wait(589);
    const d = path.p.dispatch({ kind: 'endPressed', at: 590 });
    path.said.push({ at: 590, d });
    if (d.say !== null) path.p.dispatch({ kind: 'spoken', at: 593, move: d.move, line: d.say, outcome: 'played' });
    return { path, d };
  };

  for (const track of ['R', 'S'] as const) {
    it(`${track}: End → the complexity question first, then the self-assessment, then the last questions`, () => {
      const { path, d } = end(track);
      expect(asksComplexity(d.say), d.say ?? '').toBe(true);
      expect(path.p.view().phase).toBe('wrapUp');
      const next = path.talk(600, 'I think it is O of n times k', 'complexity', { time: 'O(n*k)' });
      expect(next.move).toBe('selfAssess');
      expect(next.say).toMatch(/how do you think it went\?$/i);
      expect(asksComplexity(next.say)).toBe(false);
      const last = path.talk(615, 'I think it went okay but I did not finish', 'answer');
      expect(last.move).toBe('wrapUp');
      expect(path.said.filter((x) => asksComplexity(x.d.say))).toHaveLength(1);
    });
  }

  it('"I don\'t know" to it goes to the self-assessment too, and silence does not hang the wrap-up', () => {
    const { path } = end('R');
    expect(path.talk(600, "I don't know", 'answer').move).toBe('selfAssess');
    const other = end('R').path;
    other.wait(640);
    expect(other.said.some((x) => x.d.move === 'selfAssess')).toBe(true);
  });

  it('not asked when the complexity was covered, nor when the code passed', () => {
    const path = extend('R');
    path.talk(582, 'The time is O of amount times coins and the space is O of amount', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    path.wait(589);
    expect(path.p.dispatch({ kind: 'endPressed', at: 590 }).move).toBe('selfAssess');
    const after = passed('R');
    after.talk(615, 'I do not know', 'answer');
    after.talk(630, 'No idea', 'answer');
    after.wait(640);
    const e = after.p.dispatch({ kind: 'endPressed', at: 641 });
    expect(asksComplexity(e.say), e.say ?? '').toBe(false);
  });
});
