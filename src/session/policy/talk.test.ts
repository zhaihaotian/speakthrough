// Layer-1 lines of v0.3 and the small readers behind them: variants by count, the number parser,
// the text cues, and each reply that reads the code facts.

import { describe, expect, it } from 'vitest';
import type { CodeFacts } from '@/contracts';
import { SUMMARY_V1 } from '../fixtures/evidenceCoinChange';
import { approachCue, frustrated, isFillerOnly, normalise, roleConfusion, sentenceCount, trailingIntent } from './cues';
import { sameValue, statedValue } from './numbers';
import {
  ASK_COMPLEXITY_REACT, ENCOURAGE, GO_AHEAD_REACT, RUN_IT, crashQuestion, failReplyLine, rephraseFor,
} from './talkLines';
import { createV3, variant } from './v3state';
import { begin, OPTIMAL, said, turnOf, typed } from './testkit';

const FACTS: CodeFacts = { lines: [], missingLines: [], syntax: { ok: true, line: null, message: null }, codeLines: 9, changedSinceJudge: true };

describe('variants are chosen by count, never by chance', () => {
  it('rotates through the set and skips a line that was just said', () => {
    const v = createV3();
    expect([0, 1, 2, 3].map(() => variant(v, 'run', RUN_IT))).toEqual([RUN_IT[0], RUN_IT[1], RUN_IT[2], RUN_IT[0]]);
    const w = createV3();
    expect(variant(w, 'k', ENCOURAGE, [ENCOURAGE[0]])).toBe(ENCOURAGE[1]);
  });

  it('every v0.3 variant set has 2–3 distinct lines and none breaks a house rule', () => {
    for (const set of [RUN_IT, ASK_COMPLEXITY_REACT, GO_AHEAD_REACT, ENCOURAGE]) {
      expect(set.length).toBeGreaterThanOrEqual(2);
      expect(new Set(set).size).toBe(set.length);
      for (const line of set) expect(line).not.toMatch(/wrong|good question|up to you|\bassume\b|what do you think/i);
    }
    for (const line of RUN_IT) expect(line).toMatch(/run it|go ahead/i);
  });
});

describe('the number parser', () => {
  it.each([
    ['Yeah, we definitely return -1.', '-1'],
    ['Yes okay sorry I forgot to return the negative one if there is no', '-1'],
    ['it should return minus one', '-1'],
    ['it gives zero', '0'],
    ['I think the answer is twenty one', '21'],
    ['the result is 20,000', '20000'],
    ['maybe two or three', null],
    ['no number here', null],
  ])('%s → %s', (text, value) => {
    expect(statedValue(text)).toBe(value);
  });

  it('compares values, not spellings', () => {
    expect(sameValue('-1', ' -1.0')).toBe(true);
    expect(sameValue('-1', '0')).toBe(false);
  });
});

describe('cues', () => {
  it('filler-only, frustration, plan words, the done veto, role confusion, sentences', () => {
    expect(isFillerOnly('Um ah')).toBe(true);
    expect(isFillerOnly('um, ah')).toBe(true);
    expect(isFillerOnly('um okay')).toBe(false);
    expect(frustrated('Oh no, this is so frustrating.')).toBe(true);
    expect(frustrated('this is fine')).toBe(false);
    expect(approachCue('so I will use dynamic programming')).toBe(true);
    expect(approachCue('And dp[0] is 0, because we need zero coins for it.')).toBe(false);
    expect(trailingIntent('Yeah, I think I finished. You can take a look at my code, and let me run it first.')).toBe(true);
    expect(trailingIntent("Let me check it. Okay, I'm done.")).toBe(false);
    expect(roleConfusion('I will add a check to return -1')).toBe(true);
    expect(sentenceCount('Line 11, `if dp[amount] == 999999 :`, parses fine. What about dp[i]?')).toBe(2);
    expect(normalise('Sure,  go ahead!')).toBe('sure go ahead');
  });
});

describe('replies that read the facts', () => {
  it('the failing-input reply: value, crash, line, question; agreement words never appear', () => {
    const crash = { type: 'IndexError', line: 10, lineText: 'dp[i] = min(dp[i] , dp[i - value] + 1)' };
    const same = failReplyLine({ input: 'coins = [2], amount = 3', expected: '-1', value: '-1', valueMatches: true, crash, rung: 1 });
    // Fix wave, decision 5: line 10 has two subscripts of dp and no fact says which overflowed.
    // Wave 4 (ACC-m5): at most two sentences; the acknowledgement and the crash are one.
    expect(same).toBe("Okay, -1 is what I'd expect there, but on coins = [2], amount = 3, line 10 raises an IndexError first. How long is `dp` there, and which index on that line reaches past its end?");
    const differs = failReplyLine({ input: 'coins = [3, 7], amount = 0', expected: '0', value: '-1', valueMatches: false, crash: { type: 'IndexError', line: 5, lineText: 'dp[value] = 1' }, rung: 1 });
    expect(differs).toBe("Okay, you'd return -1, but for coins = [3, 7], amount = 0 I'd expect 0, and line 5 raises an IndexError first. How long is `dp` there, and what is `value`?");
    const rung2 = failReplyLine({ input: 'x', expected: '1', value: null, valueMatches: false, crash, rung: 2 });
    expect(rung2).toContain('line 10, `dp[i] = min(dp[i] , dp[i - value] + 1)`,');
    const noCrash = failReplyLine({ input: '"abba"', expected: '2', value: '3', valueMatches: false, crash: null, rung: 1 });
    expect(noCrash).toBe("Okay, you'd return 3, but for \"abba\" I'd expect 2. Where does your code go a different way?");
    for (const line of [same, differs, rung2, noCrash]) expect(line).not.toMatch(/\b(yes|right|correct|exactly|sure|good|wrong)\b/i);
    expect(crashQuestion('x = y', 'ValueError')).toBe('What do the values look like on that line?');
  });

  it('rephrase table: a plainer wording per pending question', () => {
    expect(rephraseFor('complexity', null)).toMatch(/^I mean: how does the running time grow/);
    expect(rephraseFor('failingInput', '"abba"')).toContain('"abba"');
    expect(rephraseFor('followUp', null)).toBeNull();
  });

  it('answerCode: a syntax error, a line that parses, a missing line, no line named', () => {
    const ask = (facts: CodeFacts) => {
      const p = begin();
      p.dispatch({ kind: 'floor', at: 1, open: false });
      return p.dispatch({ kind: 'turn', at: 30, heardAt: 29, turn: turnOf('is line 3 right', 'codeQuestion'), facts, brain: null });
    };
    expect(ask({ ...FACTS, syntax: { ok: false, line: 3, message: "expected ':'" } }).say).toMatch(/^Python stops at line 3: expected ':'\. (Want|Can you) /);
    // Fix wave, ACC-m5: two sentences at most.
    expect(ask({ ...FACTS, lines: [{ line: 3, text: '    for i in s:' }] }).say).toBe('Line 3 is `for i in s:`, and Python reads it fine. Which part are you unsure about?');
    expect(ask({ ...FACTS, missingLines: [40] }).say).toBe('Your code has only 9 lines. Which line do you mean?');
    expect(ask(FACTS).say).toBe('Python reads your code fine. Which part are you unsure about?');
    expect(ask({ ...FACTS, syntax: null }).say).toBe('Which line do you mean?');
  });

  it('answerCode after a crashed judge points at the crash', () => {
    const p = begin();
    p.dispatch({ kind: 'floor', at: 1, open: false });
    p.dispatch(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    p.dispatch(typed(40));
    p.dispatch({ kind: 'run', at: 50, ok: true });
    p.dispatch({ kind: 'doneButton', at: 60 });
    p.dispatch({ kind: 'judged', at: 61, version: 1, result: SUMMARY_V1 });
    const d = p.dispatch({ kind: 'turn', at: 90, heardAt: 89, turn: turnOf('why does it crash', 'codeQuestion'), facts: { ...FACTS, changedSinceJudge: false }, brain: null });
    expect(d.say).toBe('The last test run crashed on line 10 with an IndexError. What could be out of range there?');
    // Fix wave, decision 6: after an edit the crash belongs to the last run. The same question
    // right after is not asked twice (ACC-m2).
    const e = p.dispatch({ kind: 'turn', at: 120, heardAt: 119, turn: turnOf('so why does it crash', 'codeQuestion'), facts: FACTS, brain: null });
    expect(e.say).toBe('The last run, before your edit, crashed on line 10 with an IndexError. Which part are you unsure about?');
  });

  it('checkIdea: no plan yet → the steps; plan without complexity → complexity; all covered → go ahead', () => {
    const p = begin();
    p.dispatch({ kind: 'floor', at: 1, open: false });
    const check = (at: number) => p.dispatch({ kind: 'turn', at, heardAt: at - 1, turn: turnOf('Is that okay?', 'checkIdea'), facts: FACTS, brain: null });
    expect(check(20)).toMatchObject({ move: 'react', say: 'Tell me how it would work, step by step.' });
    p.dispatch(said(30, 'approach', { approach: OPTIMAL }));
    const d = check(40);
    expect(d.move).toBe('askComplexity');
    expect(ASK_COMPLEXITY_REACT).toContain(d.say);
    p.dispatch(said(50, 'complexity', { time: 'O(n)', space: 'O(k)' }));
    expect(check(60).say).toMatch(/Go ahead|Keep going|Carry on/);
  });

  it('willRun and the done veto: "I finished, let me run it first" starts no judge', () => {
    const p = begin();
    p.dispatch({ kind: 'floor', at: 1, open: false });
    p.dispatch(said(20, 'approach', { approach: OPTIMAL, time: 'O(n)', space: 'O(k)' }));
    p.dispatch(typed(40));
    const text = 'I think I finished, let me run it first.';
    const d = p.dispatch({ kind: 'turn', at: 60, heardAt: 59, turn: turnOf(text, 'done'), facts: FACTS, brain: null });
    expect(d.effects).not.toContain('judge');
    expect(RUN_IT).toContain(d.say);
    const done = p.dispatch({ kind: 'turn', at: 80, heardAt: 79, turn: turnOf("Okay, I'm done.", 'done'), facts: FACTS, brain: null });
    expect(done.effects).toContain('judge');
  });
});
