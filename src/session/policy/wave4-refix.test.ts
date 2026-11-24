// Iteration 2, wave 4 refix of the policy package: the review's major M1 (finished answers taken
// for cut-off turns) and minors m1-m6. Each test failed before the fix.

import { describe, expect, it } from 'vitest';
import type { BrainVerdict, CodeFacts } from '@/contracts';
import { claimClosesTurn, dangling, sentenceCount } from './cues';
import { onCodeChanged } from './approach';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { createState } from './state';
import { guardReason } from './supervise';
import { syntaxLine } from './talkLines';
import { initWith, turnOf } from './testkit';
import { newTurn } from './turn';
import { CODE_V3, extend, passed } from './wave4-path';

const NO_FACTS: CodeFacts = { lines: [], missingLines: [], syntax: null, codeLines: 0, changedSinceJudge: true };
const GO_ON = /^(Mm-hm, )?go on\.$/i;

describe('M1: common finished answers are not cut off', () => {
  it('spoken endings without a closing mark stay finished', () => {
    for (const text of [
      "No I don't think so", 'Yes I think so', "I think that's all I have", "o of n time and o of n space that's what I have",
      'I am not sure what it means', 'that is what we need', 'it is what it is', 'yes I can', 'I think it is', 'I hope so',
    ]) expect(dangling(text), text).toBe(false);
  });

  it('real cut-offs still are', () => {
    for (const text of [
      'so I will use dynamic programming to solve this problem the DPI which means you need',
      'the time is O of n and the space is', 'and then we can', 'we iterate over each amount and', 'and so',
    ]) expect(dangling(text), text).toBe(true);
    expect(claimClosesTurn('the time is O of n and the space is')).toBe(false);
    expect(claimClosesTurn('It is O of amount times coins time and O of amount space, that is what I have')).toBe(true);
  });

  it('A (R, after the pass): a stated complexity ending "that is what I have" is taken, not told to go on', () => {
    const path = passed('R');
    const d = path.talk(615, 'It is O of amount times coins time and O of amount space, that is what I have', 'complexity', { time: 'O(n*k)', space: 'O(n)' });
    expect(d.say ?? '').not.toMatch(/go on/i);
    expect(path.p.view().complexity.time).not.toBeNull();
    expect(path.p.view().complexity.space).not.toBeNull();
  });

  it('B (R, End pressed): the wrap complexity "that is all I have" is recorded; "No I don\'t think so" ends the interview', () => {
    const path = extend('R');
    path.wait(589);
    const end = path.p.dispatch({ kind: 'endPressed', at: 590 });
    if (end.say) path.p.dispatch({ kind: 'spoken', at: 593, move: end.move, line: end.say, outcome: 'played' });
    const a = path.talk(600, 'I think it is O of n times k, that is all I have', 'complexity', { time: 'O(n*k)' });
    expect(a.say ?? '').toMatch(/how do you think it went/i);
    expect(path.p.view().complexity.time).not.toBeNull();
    const b = path.talk(630, 'I think it went okay but I did not finish', 'answer');
    expect(path.p.view().pending, b.say ?? '').toBe('questions');
    const c = path.talk(650, "No I don't think so", 'answer');
    expect(c.say ?? '').not.toMatch(GO_ON);
    expect(c.effects).toContain('finish');
  });

  it('C (S, after the pass): "I am not sure what it means" gets decision 7\'s explanation', () => {
    const path = passed('S');
    const d = path.talk(615, 'I am not sure what it means', 'answer');
    expect(d.say ?? '').toMatch(/I mean/);
  });

  it('the brain is not refused on a finished answer that only looks cut off', () => {
    const s = createState(initWith());
    s.phase = 'wrapUp';
    const v = { kind: 'answer', also: [], intent: 'ack', say: '', answersPending: true } as unknown as BrainVerdict;
    const brief = { maySpeak: true, addressed: false, mandatory: false, fallback: { say: null } } as never;
    const ctx = { facts: NO_FACTS, text: 'yes I can', encourageBefore: null, recent: [], unfinished: false };
    expect(guardReason(s, brief, v, 'Okay, thanks.', ctx)).toBeNull();
    expect(guardReason(s, brief, v, 'Okay, thanks.', { ...ctx, unfinished: true })).toBe('turn cut off mid-sentence');
  });
});

describe('m1 and m2: a real cut-off', () => {
  const cutOff = (silence: number): { say: string | null; time: string | null } => {
    const path = passed('R');
    path.wait(610);
    const p = path.p;
    p.dispatch({ kind: 'floor', at: 611, open: true });
    const turn = turnOf('so the time is O of n and the space is', 'complexity', { time: 'O(n)' }, { startedAt: 611 });
    const d = p.dispatch({ kind: 'turn', at: 615 + silence, heardAt: 615, turn, facts: evidenceFacts(CODE_V3, CODE_V3), brain: null });
    return { say: d.say, time: p.view().complexity.time };
  };

  it('closed 1.2 s after the last word: no "Go on." into a pause to think', () => {
    expect(cutOff(1.2).say).toBeNull();
  });

  it('closed after the dangling wait: a short "Go on."', () => {
    expect(cutOff(4.6).say ?? '').toMatch(GO_ON);
  });

  it('the time already stated is recorded', () => {
    expect(cutOff(1.2).time).toBe('O(n)');
  });
});

describe('m3: "my line" in a statement is not a question about the line', () => {
  it('"Okay I will change my line" right after line 11 was discussed is not answered as a question about it', () => {
    const r = replayEvidence({ track: 'R', until: 469 });
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 470.8, open: true });
    const turn = turnOf('okay I will change my line', 'answer', {}, { startedAt: 470.8 });
    const d = p.dispatch({ kind: 'turn', at: 477.2, heardAt: 475, turn, facts: evidenceFacts(CODE_V3, null), brain: null });
    expect(d.say ?? '').not.toMatch(/line 11|which part/i);
  });
});

describe('m4: a dropped crash line that quotes the code is not asked again after an edit', () => {
  it('codeChanged clears it', () => {
    const s = createState(initWith());
    s.v3.reask = { move: 'probe', line: 'On X, line 10, `dp[i] = dp[i - value] + 1`, raises an IndexError. Why?', pending: 'failingInput' };
    onCodeChanged(s, newTurn(100), 12, 300);
    expect(s.v3.reask).toBeNull();
  });
});

describe('m5: Python messages with their own sentence', () => {
  it('the syntax line keeps two sentences and no "?."', () => {
    const line = syntaxLine(3, 'invalid syntax. Perhaps you forgot a comma?', 'Want to fix that first?');
    expect(sentenceCount(line), line).toBeLessThanOrEqual(2);
    expect(line).not.toMatch(/\?\./);
    expect(line).toMatch(/line 3: invalid syntax\./);
  });
});

describe('m6: the brain may not send them to run tests that already ran', () => {
  const v = { kind: 'willRun', also: [], intent: 'ack', say: '', answersPending: false } as unknown as BrainVerdict;
  const brief = { maySpeak: true, addressed: true, mandatory: false, fallback: { say: null } } as never;
  const ctx = (changed: boolean) => ({ facts: { ...NO_FACTS, changedSinceJudge: changed }, text: 'let me run it', encourageBefore: null, recent: [] });

  it('while the tests run, or after they ran on this same code', () => {
    const s = createState(initWith());
    s.phase = 'coding';
    s.judge.waitingSince = 50;
    expect(guardReason(s, brief, v, 'Sure, go ahead and run it.', ctx(true))).toBe('tests already ran');
    s.judge.waitingSince = null;
    s.v3.lastJudge = { version: 1, at: 60, summary: { passed: 9, total: 15, allPassed: false, tooSlow: false, error: null, shortestFail: null } };
    expect(guardReason(s, brief, v, 'Sure, go ahead and run it.', ctx(false))).toBe('tests already ran');
    expect(guardReason(s, brief, v, 'Sure, go ahead and run it.', ctx(true))).not.toBe('tests already ran');
  });
});
