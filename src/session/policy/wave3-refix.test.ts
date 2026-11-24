// Iteration-2 fix wave, second pass on the policy part: the findings of the independent review of
// wave 3 (MAJOR-1 … MAJOR-3, minor-1, minor-3, minor-4). Each test failed on the wave-3 build.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, CodeFacts, Decision, Policy } from '@/contracts';
import { createPolicy } from '../policy';
import { questionSentence } from './cues';
import { guardReason } from './supervise';
import { COMPLEXITY_SHORT, GO_ON, PARK_COMPLEXITY, PARK_LINES, crashQuestion, failReplyLine } from './talkLines';
import { OPTIMAL, initWith, turnOf } from './testkit';
import { createState } from './state';

const NO_FACTS: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };
const COMPLEXITY_Q = /complexit|running time grow|work grow|extra memory/i;

/** A rules-only session (no brain) where the complexity question was just asked and played. */
function asked(): { p: Policy; at: number } {
  const p = createPolicy(initWith());
  p.dispatch({ kind: 'start', at: 0 });
  p.dispatch({ kind: 'floor', at: 20, open: true });
  const plan = turnOf('I keep a window of the last seen letters', 'approach', { approach: OPTIMAL });
  const d = p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn: plan, facts: NO_FACTS, brain: null });
  expect(d.move).toBe('askComplexity');
  p.dispatch({ kind: 'spoken', at: 33, move: d.move, line: d.say ?? '', outcome: 'played' });
  return { p, at: 33 };
}

function answer(p: Policy, at: number, text: string, outcome: 'played' | 'dropped' = 'played'): Decision {
  const d = p.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: turnOf(text, 'answer'), facts: NO_FACTS, brain: null });
  if (d.say !== null) p.dispatch({ kind: 'spoken', at: at + 2, move: d.move, line: d.say, outcome });
  return d;
}

const isGoOn = (d: Decision): boolean => (GO_ON as readonly string[]).includes(d.say ?? '');

describe('MAJOR-1: "that is my idea" after the complexity question does not get "go on" forever', () => {
  it('at most one go-on, then the re-ask, then the parking line', () => {
    const { p } = asked();
    const ds = ['So the window starts at zero and moves right', 'Yes, that is my idea', 'Yeah', 'That is all']
      .map((text, i) => answer(p, 40 + 10 * i, text));
    expect(ds.filter(isGoOn).length).toBeLessThanOrEqual(1);
    const reask = ds.findIndex((d) => COMPLEXITY_Q.test(questionSentence(d.say ?? '') ?? ''));
    expect(reask, ds.map((d) => d.say).join(' | ')).toBeGreaterThanOrEqual(0);
    const park = ds.findIndex((d) => (PARK_LINES as readonly string[]).includes(d.say ?? ''));
    expect(park).toBeGreaterThan(reask);
    expect(p.view().pending).toBeNull();
  });

  it('a wrap-up ("Yes, that is my idea") right after the question is re-asked at once, not met with "go on"', () => {
    const { p } = asked();
    const d = answer(p, 40, 'Yes, that is my idea');
    expect(isGoOn(d)).toBe(false);
    expect(questionSentence(d.say ?? '') ?? '').toMatch(COMPLEXITY_Q);
  });

  // Wave 7, decision 3: the explaining turn gets the short re-ask instead of the go-on it got here.
  it('a dropped short re-ask is not counted: the next explaining turn gets it again', () => {
    const { p } = asked();
    const isShort = (d: Decision): boolean => (COMPLEXITY_SHORT as readonly string[]).includes(d.say ?? '');
    expect(isShort(answer(p, 40, 'So the window starts at zero and moves right', 'dropped'))).toBe(true);
    const again = answer(p, 50, 'and when a letter repeats the start jumps past it');
    expect(isShort(again), again.say ?? 'null').toBe(true);
  });
});

describe('MAJOR-2: a hedge in the middle of an explanation does not park the question', () => {
  it('"I\'m not sure this is right, but …" keeps the question open and does not send them to code', () => {
    const { p } = asked();
    const d = answer(p, 40, "I'm not sure this is right, but the window moves when we see a letter again");
    expect(p.view().pending).toBe('complexity');
    expect(d.say ?? '').not.toMatch(/code/i);
  });

  it('"I don\'t know if this works, but …" keeps it open too', () => {
    const { p } = asked();
    answer(p, 40, "I don't know if this works, but we move the left side forward each time");
    expect(p.view().pending).toBe('complexity');
  });

  it('a real "I don\'t know" still parks it', () => {
    for (const text of ["I'm not sure", "I don't know the big O", 'Not sure about the complexity, sorry']) {
      const { p } = asked();
      expect(answer(p, 40, text).say, text).toBe(PARK_COMPLEXITY);
    }
  });
});

describe('MAJOR-3: nested and 2-D subscripts never name one index', () => {
  it('dp[coins[j]] names the outer list and no single index', () => {
    const q = crashQuestion('dp[coins[j]] = 1', 'IndexError');
    expect(q).not.toMatch(/what is `j`|`coins` there/);
    expect(q).toMatch(/`dp`/);
    expect(q).toMatch(/which index/);
  });

  it('grid[i][j] names no single index', () => {
    for (const line of ['grid[i][j] += 1', 'x = grid[i][j] + grid[i][j - 1]']) {
      const q = crashQuestion(line, 'IndexError');
      expect(q, line).not.toMatch(/what is `i`|what is `j`/);
      expect(q, line).toMatch(/which index/);
    }
  });

  it('one plain subscript is still named, and a list literal is not taken for a subscript', () => {
    expect(crashQuestion('dp[i] = 0', 'IndexError')).toBe('How long is `dp` there, and what is `i`?');
    expect(crashQuestion('dp = [0] * n + dp[k]', 'IndexError')).toBe('How long is `dp` there, and what is `k`?');
  });
});

describe('minor-1: a dropped parking line is said at the next turn', () => {
  it('the candidate hears that the question is parked', () => {
    const { p } = asked();
    answer(p, 40, 'Yes, that is my idea');
    const parked = answer(p, 50, 'That is all', 'dropped');
    expect(parked.say).toBe(PARK_COMPLEXITY);
    const next = answer(p, 60, 'So should I start?');
    expect((PARK_LINES as readonly string[]).includes(next.say ?? ''), next.say ?? '').toBe(true);
  });
});

describe('minor-3: the stale crash reply asks about the last run, not "there"', () => {
  // Wave 4 (N5) retires the past-tense quiz: a crash of code edited since is not quizzed at all;
  // the reply says the run was before the edit and asks to run it again.
  it('past tense with stale facts', () => {
    const line = failReplyLine({
      input: 'coins = [2], amount = 3', expected: '-1', value: null, valueMatches: false, rung: 1, stale: true,
      crash: { type: 'IndexError', line: 10, lineText: 'dp[i] = dp[i - value] + 1' },
    });
    expect(line).toMatch(/The last run was before your edit/);
    expect(line).not.toMatch(/How long is/);
  });
});

describe('minor-4: a neutral "go ahead and walk me through it" is not taken for a go-ahead to code', () => {
  it('passes the guard; "Sounds good, go ahead." does not', () => {
    const s = createState(initWith());
    s.phase = 'discussing';
    s.complexityAskedBeforeCoding = true;
    const v = { kind: 'answer', also: [], intent: null, say: '', answersPending: true } as unknown as BrainVerdict;
    const brief = { maySpeak: true, addressed: true, mandatory: false, fallback: { say: null } } as never;
    const ctx = { facts: NO_FACTS, text: '', encourageBefore: null, recent: [] };
    expect(guardReason(s, brief, v, 'Sure, go ahead and walk me through it.', ctx)).not.toBe('go-ahead without a time claim');
    expect(guardReason(s, brief, v, 'Sounds good, go ahead.', ctx)).toBe('go-ahead without a time claim');
  });
});
