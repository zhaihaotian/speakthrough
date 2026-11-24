// Iteration 2, wave 5 re-fix, policy package: what the wave-5 review found in the safety net, the
// narrowed detector, the stale-crash offer and the deferral. Each test failed before the change.

import { describe, expect, it } from 'vitest';
import type { Decision } from '@/contracts';
import { CODE_V1, CODE_V2, SUMMARY_V2 } from '../fixtures/evidenceCoinChange';
import { dangling } from './cues';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { DEFER_LINE, GO_ON, GO_ON_SHORT, RUN_IT, staleCrashLine } from './talkLines';
import { turnOf } from './testkit';
import { passed } from './wave4-path';
import { early } from './wave5-kit';

const CUT = 'I would use dynamic programming with a dp array, which means you need';
const DP = { approach: { id: 'dp-bottom-up', quality: 'optimal' } } as const;
const isGoOn = (line: string | null): boolean => [...GO_ON, ...GO_ON_SHORT].includes(line as never);

describe('M1: a verb alone does not finish a sentence that ends on a preposition', () => {
  it('"I would go with", "we start by", "I was thinking about" stay cut off', () => {
    for (const text of [
      'I think I would go with', 'okay so we start by', 'I was thinking about', 'so we loop through',
      'it is based on', 'first we iterate over', "I'm thinking of", 'we start with', 'it could be done with',
      'we have to deal with', 'my idea is that we loop through', 'I think that we iterate over',
    ]) expect(dangling(text), text).toBe(true);
  });

  it('a relative clause still strands one: "the array that we loop through", "the one I\'m going with"', () => {
    for (const text of ['that is the array that we loop through', "that's the one I'm going with", 'which coin we start with'])
      expect(dangling(text), text).toBe(false);
  });

  it('after the dangling wait, "I would go with" gets "go on", not the approach question again', () => {
    const e = early(186);
    const { d } = e.talk(190, 'I think I would go with', 'approach', DP, 4.6);
    expect(isGoOn(d.say), d.say ?? 'null').toBe(true);
  });
});

describe('m1: a deferral does not swallow a stated answer', () => {
  it('"dynamic programming with a dp array, I\'ll explain the details later" is taken as the approach', () => {
    for (const text of ["dynamic programming with a dp array, I'll explain the details later", 'I would use DP, more on that later']) {
      const e = early(186);
      const { d } = e.talk(190, text, 'approach', DP);
      expect(d.say, text).not.toBe(DEFER_LINE);
      expect(d.say, text).not.toBeNull();
    }
  });
});

describe('m2: a yes to "shall we run it again?" gets the run line', () => {
  it('"yes", "yeah", "sure" after the R 465 offer: "go ahead and run it", not "go on"', () => {
    for (const [text, cat] of [['yes', 'answer'], ['yeah', 'smallTalk'], ['sure', 'answer']] as const) {
      const r = replayEvidence({ track: 'R', until: 466 });
      const last = r.turnStep(34).decision;
      r.policy.dispatch({ kind: 'spoken', at: 475, move: last.move, line: last.say ?? '', outcome: 'played' });
      const d = r.policy.dispatch({ kind: 'turn', at: 478, heardAt: 477, turn: turnOf(text, cat), facts: evidenceFacts(CODE_V2, 'old'), brain: null });
      expect(RUN_IT as readonly string[], text).toContain(d.say);
    }
  });

  it('"no, wait" is not a yes', () => {
    const r = replayEvidence({ track: 'R', until: 466 });
    const last = r.turnStep(34).decision;
    r.policy.dispatch({ kind: 'spoken', at: 475, move: last.move, line: last.say ?? '', outcome: 'played' });
    const d = r.policy.dispatch({ kind: 'turn', at: 478, heardAt: 477, turn: turnOf('no wait', 'answer'), facts: evidenceFacts(CODE_V2, 'old'), brain: null });
    expect(RUN_IT as readonly string[]).not.toContain(d.say);
  });
});

describe('m3: "we can come back to it" after the pass is kept', () => {
  it('the wrap-up asks the complexity once when they put it off after the pass', () => {
    const path = passed('R');
    expect(path.talk(615, 'Let me think about it more later', 'thinking').say).toBe(DEFER_LINE);
    path.wait(640);
    const end = path.p.dispatch({ kind: 'endPressed', at: 641 });
    expect(end.say ?? '').toMatch(/complexity/i);
    expect(path.p.view().pending).toMatch(/omplexity/);
  });
});

describe('m4 / m5: the safety net and the candidate moving on', () => {
  it('back to the code after the half sentence: no late answer over the typing', () => {
    const r = replayEvidence({ track: 'R', until: 420 });
    const p = r.policy;
    expect(p.view().pending).toBe('failingInput');
    p.dispatch({ kind: 'turn', at: 434.6, heardAt: 430, turn: turnOf('and here I check if the', 'thinking'), facts: evidenceFacts(CODE_V1, null), brain: null });
    const said: string[] = [];
    for (let k = 435; k <= 445; k += 1) {
      p.dispatch({ kind: 'codeChanged', at: k, lines: 10, chars: 200 + k });
      const d = p.dispatch({ kind: 'tick', at: k + 0.5 });
      if (d.say !== null) said.push(d.say);
    }
    expect(said).toEqual([]);
  });

  // A guard (review m5): it passes without the pendingSeq check too, because a turn heard before the
  // new question's playback cannot answer it (answerableAt); the check is the second lock.
  it('a new question asked between the close and the tick (a failing run): the half sentence is not answered', () => {
    const r = replayEvidence({ track: 'R', until: 420 });
    const p = r.policy;
    expect(p.dispatch({ kind: 'doneButton', at: 425 }).effects).toContain('judge');
    const half = p.dispatch({
      kind: 'turn', at: 431.2, heardAt: 430, turn: turnOf(CUT, 'approach', DP), facts: evidenceFacts(CODE_V2, CODE_V2), brain: null,
    });
    expect(half.say).toBeNull();
    const fail = p.dispatch({ kind: 'judged', at: 432, version: 3, result: SUMMARY_V2 });
    expect(p.view().pending).toBe('failingInput');
    if (fail.say !== null) p.dispatch({ kind: 'spoken', at: 432.5, move: fail.move, line: fail.say, outcome: 'played' });
    const later: Decision[] = [];
    for (let at = 433; at <= 440; at += 1) later.push(p.dispatch({ kind: 'tick', at }));
    expect(later.filter((d) => d.say !== null).map((d) => d.say)).toEqual([]);
  });
});

describe('m6: a timeout is the code\'s, not a line\'s', () => {
  it('"Your code didn\'t finish in the last run, before your edit, …"', () => {
    expect(staleCrashLine(10, 'Timeout')).toMatch(/^Your code didn't finish in the last run, before your edit/);
    expect(staleCrashLine(10, 'IndexError')).toMatch(/^Line 10 crashed/);
  });
});
