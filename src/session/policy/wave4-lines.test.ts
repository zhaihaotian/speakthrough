// Iteration 2, wave 4, policy part 2: N5 (no repeated crash question, no stale crash read out
// with its code, "this line"), the rest of ACC-M1 (a turn cut off mid-sentence gets no reaction)
// and ACC-m5 / N10 (bank lines of at most 2 sentences; no "go ahead and run it" once the tests ran).
// Each test failed before the fix.

import { describe, expect, it } from 'vitest';
import type { BrainTurn, CodeFacts, Decision } from '@/contracts';
import { scriptedBrainTurn } from '../fixtures/evidenceCoinChange';
import { dangling, questionSentence, sameQuestion, sentenceCount } from './cues';
import { evidenceFacts, replayEvidence } from './evidenceDriver';
import { failReplyLine } from './talkLines';
import { turnOf } from './testkit';
import { CODE_V3, extend, passed } from './wave4-path';

const COMPLEXITY_Q = /complexit|running time|work grow|extra memory/i;
const CRASH = { type: 'IndexError', line: 10, lineText: 'dp[i] = min(dp[i] , dp[i - value] + 1)' };

describe('N5: the crash question is never asked again in other words', () => {
  it('a change of tense or "there" / "in that run" does not make a new question', () => {
    expect(sameQuestion(
      'How long is `dp` there, and which index on that line reaches past its end?',
      'Okay. How long was `dp` in that run, and which index on that line reached past its end?',
    )).toBe(true);
    expect(sameQuestion('What could cause the IndexError on line 10?', 'What could have caused the IndexError on line 10 in that run?')).toBe(true);
    expect(sameQuestion('How long is `dp` there?', 'What is `value` there?')).toBe(false);
  });

  it('a stale crash is never read out with its code, and the reply asks to run again instead of quizzing the old run', () => {
    for (const value of [null, '-1', '0']) {
      for (const rung of [1, 2]) {
        const line = failReplyLine({ input: 'coins = [2], amount = 3', expected: '-1', value, valueMatches: value === '-1', crash: CRASH, rung, stale: true });
        expect(line, line).not.toMatch(/`/);
        expect(line, line).toMatch(/before your edit/);
        expect(line, line).toMatch(/run it again|run it now/i);
        expect(sentenceCount(line), line).toBeLessThanOrEqual(2);
      }
    }
  });

  it('pass path on R: "I fixed it" while the crash question is open gets no quiz about the old code', () => {
    const path = extend('R');
    const d = path.talk(590, 'Okay I fixed it I think it is done now', 'answer');
    expect(d.say ?? '', d.say ?? '').not.toMatch(/`/);
    expect(d.say ?? '').not.toMatch(/How long/);
  });

  it('a second stale answer does not get the same reply again', () => {
    const path = extend('R');
    const a = path.talk(590, 'I changed the first loop', 'answer');
    const b = path.talk(600, 'It returns zero now I think', 'answer', { }, evidenceFacts(CODE_V3, null));
    expect(a.say).not.toBe(b.say);
    expect(sameQuestion(a.say ?? '', b.say ?? '')).toBe(false);
  });

  it('the failing-input reply never repeats a question of the last three interviewer lines (both tracks)', () => {
    for (const track of ['R', 'S'] as const) {
      const r = replayEvidence({ track });
      const said: string[] = [];
      for (const s of r.steps) {
        const line = s.decision.say;
        if (line === null) continue;
        if (s.event.kind === 'turn' && s.decision.words === 'bank' && (s.decision.move === 'probe' || s.decision.move === 'answerCode')) {
          for (const old of said.slice(-3)) expect(sameQuestion(old, line), `${track} ${s.at}: ${line} / ${old}`).toBe(false);
        }
        said.push(line);
      }
    }
  });
});

describe('N5: "this line" after a line was discussed means that line, also while the crash question is open', () => {
  it('"your line, something wrong" right after line 11 was discussed is about line 11', () => {
    const r = replayEvidence({ track: 'R', until: 469 });
    expect(r.policy.view().pending).toBe('failingInput');
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 470.8, open: true });
    const turn = turnOf('your line and something wrong', 'answer', {}, { startedAt: 470.8 });
    const d = p.dispatch({ kind: 'turn', at: 477.2, heardAt: 475, turn, facts: evidenceFacts(CODE_V3, null), brain: null });
    expect(d.say ?? '').toMatch(/line 11/);
    expect(d.say ?? '').not.toMatch(/line 10/);
  });

  it('also when it was said over the end of that reply (the app\'s track R at 476)', () => {
    const r = replayEvidence({ track: 'R', until: 469 });
    const p = r.policy;
    p.dispatch({ kind: 'floor', at: 469.5, open: true });
    const turn = turnOf('your line And something wrong', 'answer', {}, { startedAt: 469.5 });
    const d = p.dispatch({ kind: 'turn', at: 473, heardAt: 471, turn, facts: evidenceFacts(CODE_V3, null), brain: null });
    expect(d.say ?? '').toMatch(/line 11/);
  });
});

describe('ACC-M1 (rest): a turn cut off mid-sentence', () => {
  it('dangling: the sentence stops before its end', () => {
    expect(dangling('so I will use dynamic programming to solve this problem the DPI which means you need')).toBe(true);
    expect(dangling('and then we can see how can we')).toBe(true);
    expect(dangling('we iterate over each amount and')).toBe(true);
    expect(dangling('So dp[i] means the smallest number of coins that add up to exactly i.')).toBe(false);
    expect(dangling('we use dynamic programming to maintain this')).toBe(false);
    expect(dangling('That is all I need.')).toBe(false);
    expect(dangling('Is that okay?')).toBe(false);
  });

  it('track R at 203.5: no reaction to the content and no complexity question; at most a short "go on"', () => {
    const r = replayEvidence({ track: 'R', until: 205 });
    const d = r.turnStep(22).decision;
    expect(questionSentence(d.say ?? '')).toBeNull();
    expect(d.say ?? '').not.toMatch(COMPLEXITY_Q);
    expect(d.say ?? '').not.toMatch(/makes sense|sounds|good|works/i);
    if (d.say !== null) expect(d.say).toMatch(/^(Mm-hm, )?go on\.$/i);
  });

  it('the brain may not react to a dangling turn either', () => {
    const base = scriptedBrainTurn(25) as BrainTurn;
    const brain: BrainTurn = { ...base, verdict: { ...base.verdict, answersPending: true, say: 'That makes sense. What would the time and space complexity be?', intent: 'confirm' } };
    const r = replayEvidence({ track: 'S', until: 205, brain: (seg) => (seg === 22 ? brain : undefined) });
    const d = r.turnStep(22).decision;
    expect(d.say ?? '').not.toMatch(COMPLEXITY_Q);
    expect(d.words).toBe('bank');
  });

  it('the complexity question waits for the finished thought that follows (track R)', () => {
    const r = replayEvidence({ track: 'R' });
    const asked = r.steps.find((s) => COMPLEXITY_Q.test(questionSentence(s.decision.say ?? '') ?? ''));
    expect(asked?.at ?? 0).toBeGreaterThan(206);
  });
});

describe('ACC-m5 / N10: bank lines', () => {
  const bankLines = (ds: Decision[]): string[] =>
    ds.filter((d) => d.words === 'bank' && d.say !== null && d.move !== 'opening').map((d) => d.say ?? '');

  it('every bank line has at most 2 sentences on both tracks, both codes at 464, the pass path and the wrap path', () => {
    const lines: string[] = [];
    for (const track of ['R', 'S'] as const) {
      for (const code of ['parses', 'noColon'] as const) lines.push(...bankLines(replayEvidence({ track, code }).steps.map((s) => s.decision)));
      const pass = passed(track);
      pass.talk(615, 'I do not know', 'answer');
      pass.talk(630, 'No idea', 'answer');
      pass.wait(700);
      lines.push(...bankLines(pass.said.map((x) => x.d)));
      const wrap = extend(track);
      wrap.talk(585, 'I changed the first loop', 'answer');
      wrap.wait(589);
      lines.push(...bankLines([wrap.p.dispatch({ kind: 'endPressed', at: 590 })]), ...bankLines(wrap.said.map((x) => x.d)));
    }
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) expect(sentenceCount(line), line).toBeLessThanOrEqual(2);
  });

  it('"let me run it" while the tests run, or after they ran on this same code, is not told to go ahead and run it', () => {
    const r = replayEvidence({ track: 'R', until: 376 });
    const p = r.policy;
    expect(p.dispatch({ kind: 'doneButton', at: 377 }).effects).toContain('judge');
    const facts: CodeFacts = evidenceFacts(CODE_V3, null);
    const during = p.dispatch({ kind: 'turn', at: 377.5, heardAt: 377, turn: turnOf('let me run it first', 'willRun'), facts, brain: null });
    expect(during.say ?? '').not.toMatch(/go ahead and run it|run it first|run it and see/i);
    expect(during.say ?? '').toMatch(/tests are (still )?running/i);
    p.dispatch({ kind: 'judged', at: 378, version: 1, result: { passed: 9, total: 15, allPassed: false, tooSlow: false, error: null, shortestFail: null } });
    const after = p.dispatch({ kind: 'turn', at: 395, heardAt: 394, turn: turnOf('let me run it', 'willRun'), facts: { ...facts, changedSinceJudge: false }, brain: null });
    expect(after.say ?? '').not.toMatch(/go ahead and run it|run it first|run it and see/i);
    expect(after.say ?? '').toMatch(/9 of 15/);
  });
});
